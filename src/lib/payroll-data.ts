import { and, asc, eq, gte, inArray, isNull, lt, lte } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  branches,
  leaveRecords,
  otRateHistory,
  payrollLines,
  payrollRuns,
  payrollSlips,
  salaryAdvances,
  salaryHistory,
  staffEmployments,
  staffProfiles,
  timeEntries,
  users,
  type PayType,
  type PayrollRun,
  type WhtType,
} from "@/db/schema";
import { monthDays, ownSalesCommission, shopSplitPools, shopSplitShares } from "./commission";
import { addDays, dayInTimezone, zonedDayStart, zonedRange } from "./dates";
import { shiftsOf } from "./overtime";
import {
  baseLines,
  buildSlip,
  employedDays,
  leaveLines,
  payOnDay,
  totalsOf,
  workLines,
  type PayLine,
  type PayRow,
  type Period,
  type SlipTotals,
  type WorkDay,
} from "./payroll";
import type { PayrollRules } from "./payroll-rules";
import { holidaysBetween, isHolidayFor } from "./roster-data";
import type { OtRow } from "./roster";
import { checkEntry } from "./roster-time";
import { now } from "./time";
import { entryMinutes, monthHours, needsFix } from "./time-clock";
import { round2 } from "./utils";

/*
 * A month's payroll from the database (Module 4, phase D). While the month
 * is open it is worked out live, so a changed setting or approval shows at
 * once; a locked month is read back from its stored lines and payslips.
 */

/** The payroll run row's month for a YYYY-MM month. */
export const runMonth = (month: string) => `${month}-01`;

export type Payslip = {
  profileId: string;
  userId: string | null;
  name: string;
  /** Home branch (null = all branches, e.g. an admin). */
  branchId: string | null;
  /** Branches the person clocked hours in this month. */
  workedIn: string[];
  payType: PayType | null;
  bankName: string | null;
  bankAccount: string | null;
  /** First and last day employed in the month. */
  fromDay: string | null;
  toDay: string | null;
  lines: PayLine[];
  totals: SlipTotals;
  /** Things to sort out before locking (open months only). */
  issues: {
    noPay: boolean;
    /** Entries with extra time no manager has reviewed (not paid). */
    unreviewed: number;
    /** Entries with a missed or made-up clock-out (count nothing until fixed). */
    toFix: number;
  };
};

export type PayrollMonth = {
  month: string;
  run: PayrollRun | null;
  slips: Payslip[];
  /** People with hours or sales in the month but no employment period (not paid). */
  notOnPayroll: { profileId: string; name: string }[];
};

/** The month's run, if one has been started. */
export async function payrollRun(db: DbOrTx, pharmacyId: string, month: string): Promise<PayrollRun | null> {
  const [run] = await db
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.pharmacyId, pharmacyId), eq(payrollRuns.month, runMonth(month))));
  return run ?? null;
}

/** Locked months among the YYYY-MM months of `from`..`to` (days). */
export async function lockedMonthsBetween(db: DbOrTx, pharmacyId: string, from: string, to: string): Promise<string[]> {
  const rows = await db
    .select({ month: payrollRuns.month })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.pharmacyId, pharmacyId),
        eq(payrollRuns.status, "locked"),
        gte(payrollRuns.month, runMonth(from.slice(0, 7))),
        lte(payrollRuns.month, runMonth(to.slice(0, 7))),
      ),
    );
  return rows.map((r) => r.month.slice(0, 7));
}

/** Whether the payroll of the month of `day` (YYYY-MM-DD) is locked. */
export async function monthLocked(db: DbOrTx, pharmacyId: string, day: string): Promise<boolean> {
  return (await lockedMonthsBetween(db, pharmacyId, day, day)).length > 0;
}

type Person = {
  profileId: string;
  userId: string | null;
  name: string;
  branchId: string | null;
  weeklyDayOff: number | null;
  inSso: boolean;
  whtType: WhtType;
  whtValue: number | null;
  bankName: string | null;
  bankAccount: string | null;
  periods: Period[];
  pay: PayRow[];
  ot: OtRow[];
};

async function people(db: DbOrTx, pharmacyId: string): Promise<Person[]> {
  const rows = await db
    .select({
      profileId: staffProfiles.id,
      userId: staffProfiles.userId,
      profileName: staffProfiles.name,
      userName: users.name,
      profileBranch: staffProfiles.branchId,
      userBranch: users.branchId,
      weeklyDayOff: staffProfiles.weeklyDayOff,
      inSso: staffProfiles.inSso,
      whtType: staffProfiles.whtType,
      whtValue: staffProfiles.whtValue,
      bankName: staffProfiles.bankName,
      bankAccount: staffProfiles.bankAccount,
    })
    .from(staffProfiles)
    .leftJoin(users, eq(users.id, staffProfiles.userId))
    .where(eq(staffProfiles.pharmacyId, pharmacyId))
    .orderBy(asc(staffProfiles.name));
  const ids = rows.map((r) => r.profileId);
  if (ids.length === 0) return [];
  const periods = await db
    .select({ profileId: staffEmployments.profileId, start: staffEmployments.startDate, end: staffEmployments.endDate })
    .from(staffEmployments)
    .where(and(eq(staffEmployments.pharmacyId, pharmacyId), inArray(staffEmployments.profileId, ids)));
  const pays = await db
    .select({
      profileId: salaryHistory.profileId,
      payType: salaryHistory.payType,
      amount: salaryHistory.amount,
      from: salaryHistory.effectiveFrom,
    })
    .from(salaryHistory)
    .where(and(eq(salaryHistory.pharmacyId, pharmacyId), inArray(salaryHistory.profileId, ids)));
  const ots = await db
    .select({
      profileId: otRateHistory.profileId,
      mode: otRateHistory.mode,
      rate: otRateHistory.rate,
      holidayRate: otRateHistory.holidayRate,
      from: otRateHistory.effectiveFrom,
    })
    .from(otRateHistory)
    .where(and(eq(otRateHistory.pharmacyId, pharmacyId), inArray(otRateHistory.profileId, ids)));
  return rows.map((r) => ({
    profileId: r.profileId,
    userId: r.userId,
    name: r.userName ?? r.profileName,
    branchId: r.userId ? r.userBranch : r.profileBranch,
    weeklyDayOff: r.weeklyDayOff,
    inSso: r.inSso,
    whtType: r.whtType,
    whtValue: r.whtValue,
    bankName: r.bankName,
    bankAccount: r.bankAccount,
    periods: periods.filter((p) => p.profileId === r.profileId).map(({ start, end }) => ({ start, end })),
    pay: pays.filter((p) => p.profileId === r.profileId).map(({ payType, amount, from }) => ({ payType, amount, from })),
    ot: ots
      .filter((o) => o.profileId === r.profileId)
      .map(({ mode, rate, holidayRate, from }) => ({ mode, rate, holidayRate, from })),
  }));
}

/**
 * Every payslip of an open month, worked out from the hours, leave, sales,
 * advances and hand-entered lines. Pay is for the whole pharmacy (hours and
 * sales of every branch); callers filter what a viewer may see.
 */
export async function draftPayroll(
  db: DbOrTx,
  input: { pharmacyId: string; month: string; timeZone: string; rules: PayrollRules; run: PayrollRun | null },
): Promise<PayrollMonth> {
  const { pharmacyId, month, timeZone, rules, run } = input;
  const days = monthDays(month);
  const everyone = await people(db, pharmacyId);
  const staff = everyone.filter((p) => employedDays(p.periods, days.from, days.to).length > 0);
  const ids = staff.map((p) => p.profileId);

  // Hours: closed entries by clock-in day; extra time only once approved.
  const { start, end } = zonedRange(days.from, days.to, timeZone);
  const entries = await db
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.pharmacyId, pharmacyId), gte(timeEntries.clockIn, start), lt(timeEntries.clockIn, end)));
  const todayStart = zonedDayStart(dayInTimezone(now(), timeZone), timeZone);
  const shifts = await shiftsOf(db, pharmacyId, ids, addDays(days.from, -1), addDays(days.to, 1));
  const holidays = await holidaysBetween(db, pharmacyId, days.from, days.to);
  const normalDay = Math.round(rules.normalHoursDay * 60);

  const work = new Map<string, Map<string, WorkDay>>();
  const issues = new Map<string, { unreviewed: number; toFix: number; workedIn: Set<string> }>();
  const issueOf = (id: string) => {
    const found = issues.get(id) ?? { unreviewed: 0, toFix: 0, workedIn: new Set<string>() };
    issues.set(id, found);
    return found;
  };
  for (const entry of entries) {
    const person = staff.find((p) => p.profileId === entry.profileId);
    const issue = issueOf(entry.profileId);
    issue.workedIn.add(entry.branchId);
    if (!entry.clockOut || needsFix(entry, todayStart)) {
      if (needsFix(entry, todayStart)) issue.toFix += 1;
      continue;
    }
    if (!person) continue;
    const day = dayInTimezone(entry.clockIn, timeZone);
    const mine = (shifts.get(entry.profileId) ?? []).filter((s) => s.day >= addDays(day, -1) && s.day <= addDays(day, 1));
    const paid = entryMinutes(entry, rules);
    const check = checkEntry({ clockIn: entry.clockIn, clockOut: entry.clockOut }, paid, mine, timeZone, rules.graceMinutes, normalDay);
    if (check.extraMinutes > 0 && entry.otApprovedMinutes === null) issue.unreviewed += 1;
    const approved = Math.min(entry.otApprovedMinutes ?? 0, check.extraMinutes);
    const planned = Math.min(check.plannedOtMinutes, Math.max(0, paid - check.extraMinutes));
    const regular = Math.max(0, paid - check.extraMinutes - planned);
    const holiday =
      isHolidayFor(day, person.weeklyDayOff, holidays) || mine.some((s) => s.day === day && s.kind === "holiday");
    const byDay = work.get(entry.profileId) ?? new Map<string, WorkDay>();
    const workDay = byDay.get(day) ?? { day, holiday, regular: 0, overtime: 0 };
    workDay.regular += regular;
    workDay.overtime += planned + approved;
    byDay.set(day, workDay);
    work.set(entry.profileId, byDay);
  }

  // Leave touching the month.
  const leaves = ids.length
    ? await db
        .select()
        .from(leaveRecords)
        .where(
          and(
            eq(leaveRecords.pharmacyId, pharmacyId),
            inArray(leaveRecords.profileId, ids),
            lte(leaveRecords.startDate, days.to),
            gte(leaveRecords.endDate, days.from),
          ),
        )
    : [];

  // Commission, the pharmacy's way.
  const commission = new Map<string, PayLine>();
  const allBranches = { pharmacyId, branchId: null };
  if (rules.commissionMethod === "own_sales") {
    const lines = await ownSalesCommission(db, allBranches, month, timeZone, rules);
    for (const l of lines) {
      const person = everyone.find((p) => p.userId !== null && p.userId === l.userId);
      if (!person || l.commission === 0) continue;
      commission.set(person.profileId, {
        kind: "commission",
        fromDay: null,
        toDay: null,
        quantity: l.base,
        rate: l.pct,
        multiplier: null,
        amount: l.commission,
        note: "own",
      });
    }
  } else {
    const branchRows = await db
      .select({ id: branches.id, pct: branches.shopCommissionPct })
      .from(branches)
      .where(eq(branches.pharmacyId, pharmacyId));
    const pools = await shopSplitPools(db, allBranches, month, timeZone, rules, new Map(branchRows.map((b) => [b.id, b.pct])));
    const hours = await monthHours(db, allBranches, month, timeZone, rules);
    for (const share of shopSplitShares(pools, hours)) {
      if (share.amount === 0) continue;
      commission.set(share.profileId, {
        kind: "commission",
        fromDay: null,
        toDay: null,
        quantity: round2(share.minutes / 60),
        rate: null,
        multiplier: null,
        amount: share.amount,
        note: "shop",
      });
    }
  }

  // Hand-entered lines of this month.
  const manualRows = run
    ? await db
        .select()
        .from(payrollLines)
        .where(and(eq(payrollLines.runId, run.id), eq(payrollLines.pharmacyId, pharmacyId), eq(payrollLines.manual, true)))
        .orderBy(asc(payrollLines.createdAt))
    : [];

  // Advances not yet deducted: this month's, and earlier ones missed by a locked month.
  const advanceRows = ids.length
    ? await db
        .select()
        .from(salaryAdvances)
        .where(
          and(
            eq(salaryAdvances.pharmacyId, pharmacyId),
            inArray(salaryAdvances.profileId, ids),
            isNull(salaryAdvances.runId),
            lte(salaryAdvances.day, days.to),
          ),
        )
        .orderBy(asc(salaryAdvances.day))
    : [];
  const earlier = advanceRows.filter((a) => a.day < days.from);
  const lockedEarlier = new Set(
    earlier.length ? await lockedMonthsBetween(db, pharmacyId, earlier[0].day, addDays(days.from, -1)) : [],
  );
  const advances = advanceRows.filter((a) => a.day >= days.from || lockedEarlier.has(a.day.slice(0, 7)));

  const slips: Payslip[] = staff.map((person) => {
    const employed = employedDays(person.periods, days.from, days.to);
    const lines: PayLine[] = [
      ...baseLines(person.periods, person.pay, days, rules),
      ...leaveLines(
        leaves
          .filter((l) => l.profileId === person.profileId)
          .map((l) => ({ kind: l.kind, start: l.startDate, end: l.endDate, days: l.days, paidDays: l.paidDays })),
        person.periods,
        person.pay,
        days,
        rules,
      ),
      ...workLines([...(work.get(person.profileId)?.values() ?? [])].sort((a, b) => a.day.localeCompare(b.day)), person.pay, rules, person.ot),
    ];
    const own = commission.get(person.profileId);
    if (own) lines.push(own);
    const manual: PayLine[] = manualRows
      .filter((l) => l.profileId === person.profileId)
      .map((l) => ({
        kind: l.kind,
        fromDay: l.fromDay,
        toDay: l.toDay,
        quantity: l.quantity,
        rate: l.rate,
        multiplier: l.multiplier,
        amount: l.amount,
        note: l.note,
        sourceId: l.id,
        ssoWage: l.ssoWage,
      }));
    const slip = buildSlip(
      {
        lines,
        manual,
        advances: advances
          .filter((a) => a.profileId === person.profileId)
          .map((a) => ({ id: a.id, day: a.day, amount: a.amount, note: a.note })),
        inSso: person.inSso,
        whtType: person.whtType,
        whtValue: person.whtValue,
      },
      rules,
    );
    const issue = issues.get(person.profileId);
    const payNow = payOnDay(person.pay, employed[employed.length - 1]);
    return {
      profileId: person.profileId,
      userId: person.userId,
      name: person.name,
      branchId: person.branchId,
      workedIn: [...(issue?.workedIn ?? [])],
      payType: payNow?.payType ?? null,
      bankName: person.bankName,
      bankAccount: person.bankAccount,
      fromDay: employed[0],
      toDay: employed[employed.length - 1],
      lines: slip.lines,
      totals: slip.totals,
      issues: {
        noPay: employed.every((day) => payOnDay(person.pay, day) === null),
        unreviewed: issue?.unreviewed ?? 0,
        toFix: issue?.toFix ?? 0,
      },
    };
  });

  const onPayroll = new Set(ids);
  const notOnPayroll = everyone
    .filter((p) => !onPayroll.has(p.profileId) && (issues.has(p.profileId) || commission.has(p.profileId)))
    .map((p) => ({ profileId: p.profileId, name: p.name }));
  return { month, run, slips, notOnPayroll };
}

/** A locked month, read back from its stored payslips and lines. */
export async function lockedPayroll(db: DbOrTx, pharmacyId: string, run: PayrollRun): Promise<PayrollMonth> {
  const slipRows = await db
    .select({ slip: payrollSlips, userId: staffProfiles.userId })
    .from(payrollSlips)
    .leftJoin(staffProfiles, eq(staffProfiles.id, payrollSlips.profileId))
    .where(and(eq(payrollSlips.runId, run.id), eq(payrollSlips.pharmacyId, pharmacyId)))
    .orderBy(asc(payrollSlips.name));
  const lineRows = await db
    .select()
    .from(payrollLines)
    .where(and(eq(payrollLines.runId, run.id), eq(payrollLines.pharmacyId, pharmacyId)))
    .orderBy(asc(payrollLines.createdAt), asc(payrollLines.id));
  const hours = await db
    .selectDistinct({ profileId: timeEntries.profileId, branchId: timeEntries.branchId })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.pharmacyId, pharmacyId),
        inArray(
          timeEntries.profileId,
          slipRows.length ? slipRows.map((r) => r.slip.profileId) : ["00000000-0000-0000-0000-000000000000"],
        ),
      ),
    );
  const slips: Payslip[] = slipRows.map(({ slip, userId }) => {
    const lines: PayLine[] = lineRows
      .filter((l) => l.profileId === slip.profileId)
      .map((l) => ({
        kind: l.kind,
        fromDay: l.fromDay,
        toDay: l.toDay,
        quantity: l.quantity,
        rate: l.rate,
        multiplier: l.multiplier,
        amount: l.amount,
        note: l.note,
        sourceId: l.manual ? l.id : undefined,
        ssoWage: l.ssoWage,
      }));
    return {
      profileId: slip.profileId,
      userId,
      name: slip.name,
      branchId: slip.branchId,
      workedIn: hours.filter((h) => h.profileId === slip.profileId).map((h) => h.branchId),
      payType: slip.payType,
      bankName: slip.bankName,
      bankAccount: slip.bankAccount,
      fromDay: slip.fromDay,
      toDay: slip.toDay,
      lines: sortLines(lines),
      totals: {
        gross: slip.gross,
        deductions: slip.deductions,
        net: slip.net,
        ssoWage: slip.ssoWage,
        ssoEmployee: slip.ssoEmployee,
        ssoEmployer: slip.ssoEmployer,
        ...totalsOf(lines),
      },
      issues: { noPay: false, unreviewed: 0, toFix: 0 },
    };
  });
  return { month: run.month.slice(0, 7), run, slips, notOnPayroll: [] };
}

const LINE_ORDER = [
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
  "sso",
  "advance",
  "wht",
  "deduction",
  "sso_employer",
];
function sortLines(lines: PayLine[]): PayLine[] {
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => LINE_ORDER.indexOf(a.line.kind) - LINE_ORDER.indexOf(b.line.kind) || a.index - b.index)
    .map((x) => x.line);
}

/** The month's payroll: stored when locked, worked out live otherwise. */
export async function loadPayroll(
  db: DbOrTx,
  input: { pharmacyId: string; month: string; timeZone: string; rules: PayrollRules },
): Promise<PayrollMonth> {
  const run = await payrollRun(db, input.pharmacyId, input.month);
  if (run?.status === "locked") return lockedPayroll(db, input.pharmacyId, run);
  return draftPayroll(db, { ...input, run });
}

/**
 * Which payslips a viewer may see: admins every one (or one branch's),
 * managers those of their branch (home branch or hours worked there), staff
 * only their own.
 */
export function visibleSlips(
  slips: readonly Payslip[],
  viewer: { id: string; role: string },
  branchId: string | null,
): Payslip[] {
  if (viewer.role === "staff") return slips.filter((s) => s.userId === viewer.id);
  if (branchId === null) return [...slips];
  return slips.filter((s) => s.branchId === branchId || s.workedIn.includes(branchId));
}
