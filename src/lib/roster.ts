import type { OtMode, RosterKind, StaffPosition } from "@/db/schema";
import type { PayrollRules } from "./payroll-rules";
import { round2 } from "./utils";

/*
 * Roster maths (Module 4, phase C). Pure and client-safe: the roster page,
 * its actions and the tests share it.
 *
 * Times are wall clock "HH:MM" in the pharmacy's time zone, as minutes from
 * midnight of their day. An end at or before the start ends the next day, so
 * a span can run past 1440. Days are "YYYY-MM-DD"; weekdays 0 = Sunday.
 */

export const DAY_MINUTES = 1440;

/** "09:30" -> 570; null for anything else. "24:00" is allowed as an end. */
export function parseClock(value: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value ?? "").trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (m > 59 || h > 24 || (h === 24 && m !== 0)) return null;
  return h * 60 + m;
}

/** 570 -> "09:30"; wraps past midnight (1560 -> "02:00"). */
export function formatClock(minutes: number): string {
  const m = ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Minutes as hours with one decimal: 510 -> "8.5". */
export const hoursText = (minutes: number) => String(Math.round((minutes / 60) * 10) / 10);

export type Span = { start: number; end: number };

/** Minutes of a start and end clock on their day; an end at or before the start is the next day. */
export function clockSpan(startsAt: string, endsAt: string): Span | null {
  const start = parseClock(startsAt);
  const end = parseClock(endsAt);
  if (start === null || end === null || start >= DAY_MINUTES) return null;
  return { start, end: end <= start ? end + DAY_MINUTES : end };
}

/** Paid work in a shift: its length less the break, never below zero. */
export function workMinutes(shift: { startsAt: string; endsAt: string; breakMinutes: number }): number {
  const span = clockSpan(shift.startsAt, shift.endsAt);
  if (!span) return 0;
  return Math.max(0, span.end - span.start - Math.max(0, shift.breakMinutes));
}

// ---------------------------------------------------------------------------
// Calendar days
// ---------------------------------------------------------------------------

const toUtc = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function plusDays(day: string, days: number): string {
  return fromUtc(toUtc(day) + days * 86_400_000);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(day: string): number {
  return new Date(toUtc(day)).getUTCDay();
}

/** The Monday of the week of `day` (weeks run Monday to Sunday). */
export function weekStartOf(day: string): string {
  return plusDays(day, -((weekdayOf(day) + 6) % 7));
}

export function daysFrom(first: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => plusDays(first, i));
}

/** Every day of the month "YYYY-MM". */
export function monthDayList(month: string): string[] {
  const days: string[] = [];
  for (let day = `${month}-01`; day.slice(0, 7) === month; day = plusDays(day, 1)) days.push(day);
  return days;
}

// ---------------------------------------------------------------------------
// Opening hours
// ---------------------------------------------------------------------------

export type HoursRow = { opensAt: string | null; closesAt: string | null };

/** The day's opening span: the date's special hours, else its weekday's; null = closed. */
export function openingOn(
  day: string,
  weekly: ReadonlyMap<number, HoursRow>,
  dates: ReadonlyMap<string, HoursRow>,
): Span | null {
  const row = dates.get(day) ?? weekly.get(weekdayOf(day));
  if (!row?.opensAt || !row.closesAt) return null;
  return clockSpan(row.opensAt, row.closesAt);
}

// ---------------------------------------------------------------------------
// Coverage and staffing
// ---------------------------------------------------------------------------

export type RosterPerson = {
  profileId: string;
  name: string;
  /** Has a pharmacist licence: only they count as pharmacists. */
  pharmacist: boolean;
  positions: readonly StaffPosition[];
};

export type ShiftLike = { profileId: string; day: string; startsAt: string; endsAt: string };

export type SlotRule = {
  weekdays: readonly number[];
  slotStart: string;
  slotEnd: string;
  minPeople: number;
  maxPeople: number | null;
  pharmacists: number;
  assistants: number;
  cashiers: number;
};

export type Problem = "gap" | "noPharmacist" | "fewPeople" | "fewPharmacists" | "fewAssistants" | "fewCashiers" | "tooMany";
export type SegmentStatus = "ok" | "under" | "over";

export type Segment = {
  start: number;
  end: number;
  people: string[];
  status: SegmentStatus;
  problems: Problem[];
};

export type DayCoverage = {
  day: string;
  open: Span | null;
  segments: Segment[];
  openMinutes: number;
  /** Open with nobody rostered. */
  gapMinutes: number;
  /** Open with a rule broken (gaps included). */
  underMinutes: number;
  overMinutes: number;
  noPharmacistMinutes: number;
};

/** A shift as minutes relative to midnight of `day` (from the day before or after too). */
function shiftOnDay(shift: ShiftLike, day: string): Span | null {
  const span = clockSpan(shift.startsAt, shift.endsAt);
  if (!span) return null;
  const offset = (toUtc(shift.day) - toUtc(day)) / 60_000;
  return { start: span.start + offset, end: span.end + offset };
}

/**
 * How well the roster covers one day's opening hours: the open time cut where
 * anything changes, each piece with who is there and what is wrong. A
 * person can count for several positions. `shifts` may include the days
 * before and after (night shifts).
 */
export function dayCoverage(input: {
  day: string;
  open: Span | null;
  shifts: readonly ShiftLike[];
  people: ReadonlyMap<string, RosterPerson>;
  rules: readonly SlotRule[];
  requirePharmacist: boolean;
}): DayCoverage {
  const { day, open } = input;
  const empty: DayCoverage = {
    day,
    open,
    segments: [],
    openMinutes: 0,
    gapMinutes: 0,
    underMinutes: 0,
    overMinutes: 0,
    noPharmacistMinutes: 0,
  };
  if (!open) return empty;

  const weekday = weekdayOf(day);
  const spans = input.shifts.flatMap((shift) => {
    const span = shiftOnDay(shift, day);
    return span && span.end > open.start && span.start < open.end ? [{ ...span, profileId: shift.profileId }] : [];
  });
  const rules = input.rules.flatMap((rule) => {
    if (!rule.weekdays.includes(weekday)) return [];
    const span = clockSpan(rule.slotStart, rule.slotEnd);
    return span ? [{ ...span, rule }] : [];
  });

  const cuts = new Set<number>([open.start, open.end]);
  for (const s of [...spans, ...rules]) {
    if (s.start > open.start && s.start < open.end) cuts.add(s.start);
    if (s.end > open.start && s.end < open.end) cuts.add(s.end);
  }
  const points = [...cuts].sort((a, b) => a - b);

  const segments: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    const here = [...new Set(spans.filter((s) => s.start <= start && s.end >= end).map((s) => s.profileId))];
    const persons = here.flatMap((id) => {
      const person = input.people.get(id);
      return person ? [person] : [];
    });
    const count = (test: (p: RosterPerson) => boolean) => persons.filter(test).length;
    const pharmacists = count((p) => p.pharmacist);
    const assistants = count((p) => p.positions.includes("assistant"));
    const cashiers = count((p) => p.positions.includes("cashier"));
    // Overlapping rules: the strictest of each number applies.
    const active = rules.filter((r) => r.start <= start && r.end >= end).map((r) => r.rule);
    const need = {
      people: Math.max(0, ...active.map((r) => r.minPeople)),
      pharmacists: Math.max(input.requirePharmacist ? 1 : 0, ...active.map((r) => r.pharmacists)),
      assistants: Math.max(0, ...active.map((r) => r.assistants)),
      cashiers: Math.max(0, ...active.map((r) => r.cashiers)),
    };
    const maxes = active.flatMap((r) => (r.maxPeople === null ? [] : [r.maxPeople]));
    const problems: Problem[] = [];
    if (here.length === 0) problems.push("gap");
    if (pharmacists === 0 && need.pharmacists > 0) problems.push("noPharmacist");
    else if (pharmacists < need.pharmacists) problems.push("fewPharmacists");
    if (here.length > 0 && here.length < need.people) problems.push("fewPeople");
    if (assistants < need.assistants) problems.push("fewAssistants");
    if (cashiers < need.cashiers) problems.push("fewCashiers");
    if (maxes.length > 0 && here.length > Math.min(...maxes)) problems.push("tooMany");
    const under = problems.some((p) => p !== "tooMany");
    const status: SegmentStatus = under ? "under" : problems.length > 0 ? "over" : "ok";

    const last = segments.at(-1);
    const same =
      last &&
      last.end === start &&
      last.status === status &&
      last.problems.join() === problems.join() &&
      [...last.people].sort().join() === [...here].sort().join();
    if (same) last.end = end;
    else segments.push({ start, end, people: here, status, problems });
  }

  const minutesWhere = (test: (s: Segment) => boolean) =>
    segments.filter(test).reduce((sum, s) => sum + (s.end - s.start), 0);
  return {
    day,
    open,
    segments,
    openMinutes: open.end - open.start,
    gapMinutes: minutesWhere((s) => s.problems.includes("gap")),
    underMinutes: minutesWhere((s) => s.status === "under"),
    overMinutes: minutesWhere((s) => s.status === "over"),
    noPharmacistMinutes: minutesWhere((s) => s.problems.includes("noPharmacist")),
  };
}

// ---------------------------------------------------------------------------
// Pay classes and cost of planned work
// ---------------------------------------------------------------------------

export type ShiftPay = {
  /** Normal hours (paid in the salary or the hourly rate). */
  normal: number;
  /** Overtime on a workday (1.5×). */
  ot: number;
  /** Normal hours on a day off or public holiday (+1× monthly, 2× hourly). */
  holiday: number;
  /** Overtime on a day off or public holiday (3×). */
  holidayOt: number;
};

/**
 * Splits a shift's work into pay classes, in minutes. A planned-OT shift is
 * overtime throughout; holiday work beyond the normal day is holiday
 * overtime; normal work beyond the normal day is overtime.
 */
export function classifyShift(
  shift: { kind: RosterKind; startsAt: string; endsAt: string; breakMinutes: number },
  normalDayMinutes: number,
  holidayDay: boolean,
): ShiftPay {
  const work = workMinutes(shift);
  const pay: ShiftPay = { normal: 0, ot: 0, holiday: 0, holidayOt: 0 };
  if (shift.kind === "planned_ot") {
    if (holidayDay) pay.holidayOt = work;
    else pay.ot = work;
  } else if (shift.kind === "holiday") {
    pay.holiday = Math.min(work, normalDayMinutes);
    pay.holidayOt = work - pay.holiday;
  } else {
    pay.normal = Math.min(work, normalDayMinutes);
    pay.ot = work - pay.normal;
  }
  return pay;
}

/** Minutes that count against the weekly cap on overtime plus holiday work. */
export const capMinutes = (pay: ShiftPay) => pay.ot + pay.holiday + pay.holidayOt;

export function addPay(a: ShiftPay, b: ShiftPay): ShiftPay {
  return { normal: a.normal + b.normal, ot: a.ot + b.ot, holiday: a.holiday + b.holiday, holidayOt: a.holidayOt + b.holidayOt };
}

export const NO_PAY: ShiftPay = { normal: 0, ot: 0, holiday: 0, holidayOt: 0 };

export type RateRules = Pick<
  PayrollRules,
  "hourlyRateDays" | "normalHoursDay" | "otRate" | "holidayRateMonthly" | "holidayRateHourly" | "holidayOtRate"
>;

/** Hourly rate: monthly salary ÷ days ÷ normal hours a day, or the hourly rate itself. */
export function hourlyRateOf(payType: "monthly" | "hourly", amount: number, rules: RateRules): number {
  if (payType === "hourly") return amount;
  const days = rules.hourlyRateDays > 0 ? rules.hourlyRateDays : 30;
  const hours = rules.normalHoursDay > 0 ? rules.normalHoursDay : 8;
  return amount / days / hours;
}

/** The least the law allows for an hour of overtime, as a multiple of the hourly rate. */
export const LEGAL_OT_MULTIPLE = { workday: 1.5, holiday: 3 } as const;

/** How a person's overtime is paid from a date on. */
export type OtRow = { mode: OtMode; rate: number | null; holidayRate: number | null; from: string };

/** The latest row from on or before `day` (pay or overtime rates). */
export function rowOn<R extends { from: string }>(rows: readonly R[], day: string): R | null {
  let found: R | null = null;
  for (const row of rows) if (row.from <= day && (!found || row.from > found.from)) found = row;
  return found;
}

/**
 * What an hour of overtime pays: the person's fixed rate (multiplier null),
 * or the hourly rate times the settings' multiple. `ot` is the row in force
 * that day; none, or no fixed rate for days off, means the settings' multiple.
 */
export function otPrice(
  holidayDay: boolean,
  hourlyRate: number,
  rules: Pick<RateRules, "otRate" | "holidayOtRate">,
  ot: Pick<OtRow, "mode" | "rate" | "holidayRate"> | null,
): { rate: number; multiplier: number | null } {
  const fixed = ot?.mode === "fixed" ? (holidayDay ? ot.holidayRate : ot.rate) : null;
  if (fixed !== null) return { rate: fixed, multiplier: null };
  return { rate: hourlyRate, multiplier: holidayDay ? rules.holidayOtRate : rules.otRate };
}

/**
 * The least an hour of overtime may legally pay on `day`, on a workday and
 * on a day off or holiday, from the pay in force then; null with no pay set.
 */
export function minimumOt(
  pay: readonly { payType: "monthly" | "hourly"; amount: number; from: string }[],
  day: string,
  rules: RateRules,
): { workday: number; holiday: number } | null {
  const row = rowOn(pay, day);
  if (!row || !Number.isFinite(row.amount)) return null;
  const hourly = hourlyRateOf(row.payType, row.amount, rules);
  return { workday: round2(hourly * LEGAL_OT_MULTIPLE.workday), holiday: round2(hourly * LEGAL_OT_MULTIPLE.holiday) };
}

/**
 * What the extra work costs on top of normal pay: overtime, holiday hours
 * (monthly staff get the extra only, already being paid for the day) and
 * holiday overtime. `ot` is how the person's overtime is paid that day. Not rounded.
 */
export function extraCost(
  pay: ShiftPay,
  payType: "monthly" | "hourly",
  hourlyRate: number,
  rules: RateRules,
  ot: OtRow | null = null,
): number {
  const perHour = (holidayDay: boolean) => {
    const price = otPrice(holidayDay, hourlyRate, rules, ot);
    return price.rate * (price.multiplier ?? 1);
  };
  const holidayRate = payType === "monthly" ? rules.holidayRateMonthly : rules.holidayRateHourly;
  return (
    (pay.ot / 60) * perHour(false) +
    (pay.holiday / 60) * hourlyRate * holidayRate +
    (pay.holidayOt / 60) * perHour(true)
  );
}

// ---------------------------------------------------------------------------
// Days off
// ---------------------------------------------------------------------------

/** The longest run of consecutive worked days among `days` (in order). */
export function longestRun(days: readonly string[], worked: ReadonlySet<string>): number {
  let best = 0;
  let run = 0;
  for (const day of days) {
    run = worked.has(day) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** Days off short of the rule (N per week or per month) in a period of `days`; 0 when met. */
export function daysOffShort(days: readonly string[], worked: ReadonlySet<string>, required: number): number {
  const off = days.filter((day) => !worked.has(day)).length;
  return Math.max(0, required - off);
}
