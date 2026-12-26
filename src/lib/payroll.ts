import type { LeaveKind, PayType, PayrollLineKind, WhtType } from "@/db/schema";
import { addDays, daysBetween } from "./dates";
import type { PayrollRules } from "./payroll-rules";
import { hourlyRateOf, otPrice, rowOn, type OtRow } from "./roster";
import { round2 } from "./utils";

/*
 * Month-end pay (Module 4, phase D). Pure functions: the data comes from
 * src/lib/payroll-data.ts.
 *
 *   Net = base + overtime + holiday pay + commission + other additions
 *         − social security − advances − withholding tax − other deductions
 *
 * Base salary is pro-rated by calendar days employed (days off and public
 * holidays inside employment are paid); a full month is exactly the salary.
 * Overtime, holiday pay and commission come from actual hours and sales.
 */

export type PayRow = { payType: PayType; amount: number; from: string };
export type Period = { start: string; end: string | null };

export type PayLine = {
  kind: PayrollLineKind;
  fromDay: string | null;
  toDay: string | null;
  /** Days, hours, the commission base, or the wage counted for social security. */
  quantity: number | null;
  /** Daily or hourly rate, or a percent. */
  rate: number | null;
  /** Overtime or holiday factor; null on overtime paid at a fixed rate per hour. */
  multiplier: number | null;
  /** Signed: deductions are negative. */
  amount: number;
  /** Free text on hand-entered lines; the leave kind on leave lines; "own" or "shop" on commission. */
  note: string | null;
  /** The stored row (a hand-entered line or an advance). */
  sourceId?: string;
  /** A hand-entered line that counts as wage for social security. */
  ssoWage?: boolean;
};

export type SlipTotals = {
  gross: number;
  /** Positive: social security, advances, tax and other deductions. */
  deductions: number;
  net: number;
  /** Wage counted for social security, after the floor and the ceiling (0 when not insured). */
  ssoWage: number;
  ssoEmployee: number;
  ssoEmployer: number;
  /** Overtime and holiday pay. */
  otPay: number;
  commission: number;
};

/** Kinds that make up gross pay. */
export const EARNING_KINDS: readonly PayrollLineKind[] = [
  "base",
  "unpaid_leave",
  "hourly",
  "paid_leave",
  "ot",
  "holiday",
  "holiday_ot",
  "commission",
  "addition",
  "adjustment",
];
/** Kinds taken off gross pay. */
export const DEDUCTION_KINDS: readonly PayrollLineKind[] = ["sso", "advance", "wht", "deduction"];

/** Calendar days from `from` to `to`, both counted. */
export const dayCount = (from: string, to: string) => daysBetween(from, to) + 1;

/** The pay in force on `day`: the latest row from on or before it. */
export const payOnDay = (pay: readonly PayRow[], day: string): PayRow | null => rowOn(pay, day);

export const employedOn = (periods: readonly Period[], day: string) =>
  periods.some((p) => p.start <= day && (p.end === null || p.end >= day));

/** Days of `from`..`to` the person is employed, in order. */
export function employedDays(periods: readonly Period[], from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) if (employedOn(periods, day)) days.push(day);
  return days;
}

type RateMethod = Pick<PayrollRules, "dailyRateMethod">;

/** Daily rate of a monthly salary in a month of `monthLength` days. */
export function dailyRate(salary: number, monthLength: number, rules: RateMethod): number {
  return salary / (rules.dailyRateMethod === "thirty" ? 30 : monthLength);
}

/**
 * Base salary lines of a month: one per run of employed days at the same
 * monthly salary. A whole month at one salary is exactly that salary. With
 * the "÷ 30" method the total is capped at the highest salary of the month.
 */
export function baseLines(
  periods: readonly Period[],
  pay: readonly PayRow[],
  month: { from: string; to: string },
  rules: RateMethod,
): PayLine[] {
  const length = dayCount(month.from, month.to);
  const runs: { from: string; to: string; days: number; salary: number }[] = [];
  let open: (typeof runs)[number] | null = null;
  for (let day = month.from; day <= month.to; day = addDays(day, 1)) {
    const row = employedOn(periods, day) ? payOnDay(pay, day) : null;
    const salary = row?.payType === "monthly" ? row.amount : null;
    if (salary !== null && open && open.salary === salary && addDays(open.to, 1) === day) {
      open.to = day;
      open.days += 1;
    } else if (salary !== null) {
      open = { from: day, to: day, days: 1, salary };
      runs.push(open);
    } else {
      open = null;
    }
  }
  if (runs.length === 1 && runs[0].days === length) {
    return [line("base", month.from, month.to, length, null, null, runs[0].salary)];
  }
  const lines = runs.map((r) => {
    const rate = dailyRate(r.salary, length, rules);
    return line("base", r.from, r.to, r.days, rate, null, round2(rate * r.days));
  });
  if (rules.dailyRateMethod === "thirty" && lines.length > 0) {
    const cap = Math.max(...runs.map((r) => r.salary));
    const over = round2(lines.reduce((sum, l) => sum + l.amount, 0) - cap);
    if (over > 0) {
      const last = lines[lines.length - 1];
      last.amount = round2(last.amount - over);
      last.note = "capped";
    }
  }
  return lines;
}

export type LeaveInMonth = { kind: LeaveKind; start: string; end: string; days: number; paidDays: number };

/**
 * Leave lines of a month. Monthly staff lose the unpaid days at the daily
 * rate; hourly staff are paid the paid days at a normal day's hours. A leave
 * that crosses a month (or employment) counts in proportion to its days inside.
 */
export function leaveLines(
  leaves: readonly LeaveInMonth[],
  periods: readonly Period[],
  pay: readonly PayRow[],
  month: { from: string; to: string },
  rules: Pick<PayrollRules, "dailyRateMethod" | "normalHoursDay">,
): PayLine[] {
  const length = dayCount(month.from, month.to);
  const lines: PayLine[] = [];
  for (const leave of leaves) {
    const from = leave.start > month.from ? leave.start : month.from;
    const to = leave.end < month.to ? leave.end : month.to;
    if (from > to) continue;
    const inside = employedDays(periods, from, to);
    if (inside.length === 0) continue;
    const share = inside.length / dayCount(leave.start, leave.end);
    const row = payOnDay(pay, inside[0]);
    if (!row) continue;
    if (row.payType === "monthly") {
      const unpaid = round2((leave.days - leave.paidDays) * share);
      if (unpaid <= 0) continue;
      const rate = dailyRate(row.amount, length, rules);
      lines.push(line("unpaid_leave", inside[0], inside[inside.length - 1], unpaid, rate, null, -round2(unpaid * rate), leave.kind));
    } else {
      const paid = round2(leave.paidDays * share);
      if (paid <= 0) continue;
      const rate = row.amount * rules.normalHoursDay;
      lines.push(line("paid_leave", inside[0], inside[inside.length - 1], paid, rate, null, round2(paid * rate), leave.kind));
    }
  }
  return lines;
}

/** One person's paid work on one day, in minutes. */
export type WorkDay = {
  day: string;
  /** A day off or public holiday for this person. */
  holiday: boolean;
  /** Work inside the roster (or up to a normal day when not rostered). */
  regular: number;
  /** Planned overtime and extra time a manager approved. */
  overtime: number;
};

/**
 * Pay for hours worked. Monthly staff: normal hours are in the salary;
 * overtime and holiday work are paid on top. Hourly staff: every hour, at
 * the holiday factor on a day off or holiday. Work beyond a normal day is
 * overtime, at the person's own fixed rate when `ot` has one that day. One
 * line per kind and rate.
 */
export function workLines(
  days: readonly WorkDay[],
  pay: readonly PayRow[],
  rules: Pick<
    PayrollRules,
    "hourlyRateDays" | "normalHoursDay" | "otRate" | "holidayRateMonthly" | "holidayRateHourly" | "holidayOtRate"
  >,
  ot: readonly OtRow[] = [],
): PayLine[] {
  const normalDay = Math.round(rules.normalHoursDay * 60);
  const buckets = new Map<string, { kind: PayrollLineKind; rate: number; multiplier: number | null; minutes: number; from: string; to: string }>();
  const add = (kind: PayrollLineKind, rate: number, multiplier: number | null, minutes: number, day: string) => {
    if (minutes <= 0) return;
    const key = `${kind}|${rate}|${multiplier}`;
    const bucket = buckets.get(key) ?? { kind, rate, multiplier, minutes: 0, from: day, to: day };
    bucket.minutes += minutes;
    if (day < bucket.from) bucket.from = day;
    if (day > bucket.to) bucket.to = day;
    buckets.set(key, bucket);
  };
  for (const work of days) {
    const row = payOnDay(pay, work.day);
    if (!row) continue;
    const rate = hourlyRateOf(row.payType, row.amount, rules);
    const normal = Math.min(work.regular, normalDay);
    const beyond = work.regular - normal + work.overtime;
    const price = otPrice(work.holiday, rate, rules, rowOn(ot, work.day));
    if (work.holiday) {
      add("holiday", rate, row.payType === "monthly" ? rules.holidayRateMonthly : rules.holidayRateHourly, normal, work.day);
      add("holiday_ot", price.rate, price.multiplier, beyond, work.day);
    } else {
      if (row.payType === "hourly") add("hourly", rate, 1, normal, work.day);
      add("ot", price.rate, price.multiplier, beyond, work.day);
    }
  }
  const order: PayrollLineKind[] = ["hourly", "ot", "holiday", "holiday_ot"];
  return [...buckets.values()]
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.from.localeCompare(b.from))
    .map((b) => {
      const hours = b.minutes / 60;
      return line(b.kind, b.from, b.to, round2(hours), b.rate, b.multiplier, round2(hours * b.rate * (b.multiplier ?? 1)));
    });
}

/** Social security: percent of the wage within the floor and ceiling, rounded to whole baht. */
export function ssoContribution(wage: number, pct: number, rules: Pick<PayrollRules, "ssoFloor" | "ssoCeiling">): {
  wage: number;
  amount: number;
} {
  if (wage <= 0 || pct <= 0) return { wage: 0, amount: 0 };
  const counted = Math.min(Math.max(wage, rules.ssoFloor), rules.ssoCeiling);
  return { wage: round2(counted), amount: Math.round(round2((counted * pct) / 100)) };
}

export type SlipInput = {
  /** Base, leave, work and commission lines. */
  lines: PayLine[];
  /** Hand-entered additions, deductions and adjustments. */
  manual: PayLine[];
  advances: { id: string; day: string; amount: number; note: string | null }[];
  inSso: boolean;
  whtType: WhtType;
  whtValue: number | null;
};

/** The whole payslip: earnings, social security, advances, tax and the totals. */
export function buildSlip(
  input: SlipInput,
  rules: Pick<
    PayrollRules,
    | "ssoEmployeePct"
    | "ssoEmployerPct"
    | "ssoFloor"
    | "ssoCeiling"
    | "ssoIncludeOt"
    | "ssoIncludeHoliday"
    | "ssoIncludeCommission"
  >,
): { lines: PayLine[]; totals: SlipTotals } {
  const lines = [...input.lines, ...input.manual];
  const sum = (kinds: readonly PayrollLineKind[], list: readonly PayLine[] = lines) =>
    round2(list.filter((l) => kinds.includes(l.kind)).reduce((total, l) => total + l.amount, 0));
  const gross = sum(EARNING_KINDS);

  const wageKinds: PayrollLineKind[] = ["base", "unpaid_leave", "hourly", "paid_leave"];
  if (rules.ssoIncludeOt) wageKinds.push("ot", "holiday_ot");
  if (rules.ssoIncludeHoliday) wageKinds.push("holiday");
  if (rules.ssoIncludeCommission) wageKinds.push("commission");
  const wage = round2(sum(wageKinds) + sum(["addition", "adjustment"], input.manual.filter((l) => l.ssoWage)));

  const deductions: PayLine[] = [];
  const employee = input.inSso ? ssoContribution(wage, rules.ssoEmployeePct, rules) : { wage: 0, amount: 0 };
  const employer = input.inSso ? ssoContribution(wage, rules.ssoEmployerPct, rules) : { wage: 0, amount: 0 };
  if (employee.amount > 0) {
    deductions.push(line("sso", null, null, employee.wage, rules.ssoEmployeePct, null, -employee.amount));
  }
  for (const advance of input.advances) {
    deductions.push({ ...line("advance", advance.day, advance.day, null, null, null, -advance.amount, advance.note), sourceId: advance.id });
  }
  const wht =
    input.whtType === "fixed"
      ? (input.whtValue ?? 0)
      : input.whtType === "percent" && gross > 0
        ? round2((gross * (input.whtValue ?? 0)) / 100)
        : 0;
  if (wht > 0) {
    deductions.push(line("wht", null, null, input.whtType === "percent" ? gross : null, input.whtType === "percent" ? input.whtValue : null, null, -wht));
  }
  const all = [...lines, ...deductions];
  const taken = -sum(DEDUCTION_KINDS, all);
  if (employer.amount > 0) {
    all.push(line("sso_employer", null, null, employer.wage, rules.ssoEmployerPct, null, employer.amount));
  }
  return {
    lines: all,
    totals: {
      gross,
      deductions: taken,
      net: round2(gross - taken),
      ssoWage: employee.wage,
      ssoEmployee: employee.amount,
      ssoEmployer: employer.amount,
      otPay: sum(["ot", "holiday", "holiday_ot"]),
      commission: sum(["commission"]),
    },
  };
}

/** Totals of a stored (locked) payslip's lines; the same sums as buildSlip. */
export function totalsOf(lines: readonly PayLine[]): Pick<SlipTotals, "otPay" | "commission"> {
  const sum = (kinds: readonly PayrollLineKind[]) =>
    round2(lines.filter((l) => kinds.includes(l.kind)).reduce((total, l) => total + l.amount, 0));
  return { otPay: sum(["ot", "holiday", "holiday_ot"]), commission: sum(["commission"]) };
}

function line(
  kind: PayrollLineKind,
  fromDay: string | null,
  toDay: string | null,
  quantity: number | null,
  rate: number | null,
  multiplier: number | null,
  amount: number,
  note: string | null = null,
): PayLine {
  return { kind, fromDay, toDay, quantity, rate, multiplier, amount, note };
}
