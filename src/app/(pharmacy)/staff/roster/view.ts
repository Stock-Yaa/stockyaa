import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { rosterEntries, type Branch, type LeaveKind, type RosterEntry } from "@/db/schema";
import type { MessageKey, Translate } from "@/i18n/messages";
import { leaveDays } from "@/lib/leave";
import { getPayrollRules, type PayrollRules } from "@/lib/payroll-rules";
import {
  addPay,
  capMinutes,
  classifyShift,
  dayCoverage,
  daysOffShort,
  extraCost,
  formatClock,
  hourlyRateOf,
  longestRun,
  NO_PAY,
  openingOn,
  plusDays,
  weekStartOf,
  workMinutes,
  type DayCoverage,
  type Problem,
} from "@/lib/roster";
import {
  branchRoster,
  branchSetup,
  employedOnDay,
  holidaysBetween,
  isHolidayFor,
  payOn,
  rosterStaff,
  type BranchSetup,
  type RosterStaff,
} from "@/lib/roster-data";
import { round2 } from "@/lib/utils";
import { LEAVE_LABEL } from "@/lib/staff-labels";

/* The roster page's data (Module 4, phase C): one week or one month of a branch. */

export type Warning = { tone: "danger" | "warning"; text: string };

export type PersonRow = {
  person: RosterStaff;
  /** Shifts in this branch, by day. */
  shifts: Map<string, RosterEntry[]>;
  /** Leave by day. */
  leave: Map<string, LeaveKind>;
  /** Work in this branch in the period. */
  workMinutes: number;
  /** Overtime plus holiday work of the person in the period, in every branch. */
  capMinutes: number;
  /** What the extra work in this branch costs; null when the person has no pay set. */
  extraCost: number | null;
};

export type RosterView = {
  from: string;
  to: string;
  days: string[];
  setup: BranchSetup;
  holidays: Map<string, string>;
  coverage: Map<string, DayCoverage>;
  rows: PersonRow[];
  warnings: Warning[];
  totalExtraCost: number;
  rules: PayrollRules;
  hasOpeningHours: boolean;
};

export const PROBLEM_LABEL: Record<Problem, MessageKey> = {
  gap: "roster.problem_gap",
  noPharmacist: "roster.problem_noPharmacist",
  fewPeople: "roster.problem_fewPeople",
  fewPharmacists: "roster.problem_fewPharmacists",
  fewAssistants: "roster.problem_fewAssistants",
  fewCashiers: "roster.problem_fewCashiers",
  tooMany: "roster.problem_tooMany",
};

export const hoursText = (minutes: number) => String(Math.round((minutes / 60) * 10) / 10);

/** Every day from `from` to `to`. */
export function dayRange(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = plusDays(day, 1)) days.push(day);
  return days;
}

export async function loadRosterView(
  db: DbOrTx,
  input: {
    pharmacyId: string;
    branch: Branch;
    from: string;
    to: string;
    mode: "week" | "month";
    t: Translate;
    formatDay: (day: string) => string;
  },
): Promise<RosterView> {
  const { pharmacyId, branch, from, to, t } = input;
  const days = dayRange(from, to);
  const rules = await getPayrollRules(db, pharmacyId);
  const normalDay = Math.round(rules.normalHoursDay * 60);

  // This branch's shifts, with a day either side for night shifts.
  const branchEntries = await branchRoster(db, pharmacyId, branch.id, plusDays(from, -1), plusDays(to, 1));
  const staff = await rosterStaff(db, pharmacyId, branch.id, [...new Set(branchEntries.map((e) => e.profileId))]);
  const setup = await branchSetup(db, pharmacyId, branch.id, from, to);
  // Weeks are checked whole, and runs of work need the days before.
  const wideFrom = plusDays(weekStartOf(from), -6);
  const wideTo = plusDays(weekStartOf(to), 6);
  const holidays = await holidaysBetween(db, pharmacyId, wideFrom, wideTo);
  const leave = await leaveDays(db, pharmacyId, from, to);
  const profileIds = staff.flatMap((s) => (s.profileIdOrNull ? [s.profileIdOrNull] : []));
  // Everyone's shifts in every branch, for the weekly cap and days off.
  const allEntries = profileIds.length
    ? await db
        .select()
        .from(rosterEntries)
        .where(
          and(
            eq(rosterEntries.pharmacyId, pharmacyId),
            inArray(rosterEntries.profileId, profileIds),
            gte(rosterEntries.day, wideFrom),
            lte(rosterEntries.day, wideTo),
          ),
        )
    : [];

  const people = new Map(staff.map((s) => [s.profileId, s]));
  const coverage = new Map<string, DayCoverage>();
  let hasOpeningHours = setup.weekly.size > 0 || setup.dates.size > 0;
  for (const day of days) {
    const open = openingOn(day, setup.weekly, setup.dates);
    if (open) hasOpeningHours = true;
    coverage.set(
      day,
      dayCoverage({
        day,
        open,
        shifts: branchEntries.filter((e) => e.day >= plusDays(day, -1) && e.day <= plusDays(day, 1)),
        people,
        rules: setup.rules,
        requirePharmacist: branch.requirePharmacist,
      }),
    );
  }

  const warnings: Warning[] = [];
  const rows: PersonRow[] = [];
  let totalExtraCost = 0;
  for (const person of staff) {
    const id = person.profileIdOrNull;
    const mineHere = id ? branchEntries.filter((e) => e.profileId === id && e.day >= from && e.day <= to) : [];
    const mineAll = id ? allEntries.filter((e) => e.profileId === id) : [];
    const employedSome = days.some((day) => employedOnDay(person, day));
    if (mineHere.length === 0 && !employedSome) continue;

    const shifts = new Map<string, RosterEntry[]>();
    for (const e of mineHere) shifts.set(e.day, [...(shifts.get(e.day) ?? []), e]);
    const myLeave = (id && leave.get(id)) || new Map<string, LeaveKind>();
    const holidayOn = (day: string) => isHolidayFor(day, person.weeklyDayOff, holidays);
    const payOf = (e: RosterEntry) => classifyShift(e, normalDay, holidayOn(e.day));

    let work = 0;
    let cost: number | null = 0;
    for (const e of mineHere) {
      work += workMinutes(e);
      const pay = payOn(person, e.day);
      const extra = payOf(e);
      if (capMinutes(extra) === 0) continue;
      if (!pay) cost = null;
      else if (cost !== null) cost += extraCost(extra, pay.payType, hourlyRateOf(pay.payType, pay.amount, rules), rules);
    }
    const periodPay = mineAll.filter((e) => e.day >= from && e.day <= to).reduce((sum, e) => addPay(sum, payOf(e)), NO_PAY);
    rows.push({
      person,
      shifts,
      leave: myLeave,
      workMinutes: work,
      capMinutes: capMinutes(periodPay),
      extraCost: cost === null ? null : round2(cost),
    });
    if (cost) totalExtraCost += cost;

    // Per week: the cap, and the day-off rule.
    const worked = new Set(mineAll.map((e) => e.day));
    for (let week = weekStartOf(from); week <= to; week = plusDays(week, 7)) {
      const weekDays = dayRange(week, plusDays(week, 6));
      const weekPay = mineAll.filter((e) => e.day >= week && e.day <= weekDays[6]).reduce((sum, e) => addPay(sum, payOf(e)), NO_PAY);
      const minutes = capMinutes(weekPay);
      if (minutes > rules.otCapWeek * 60) {
        warnings.push({
          tone: "danger",
          text: t("roster.warnOtCap", { name: person.name, hours: hoursText(minutes), cap: hoursText(rules.otCapWeek * 60) }),
        });
      }
      const employedAllWeek = weekDays.every((day) => employedOnDay(person, day));
      if (rules.dayOffPeriod === "week" && employedAllWeek && weekDays.some((day) => worked.has(day))) {
        const short = daysOffShort(weekDays, worked, rules.dayOffCount);
        if (short > 0) {
          warnings.push({
            tone: "warning",
            text: t("roster.warnDaysOffWeek", { name: person.name, off: rules.dayOffCount - short, required: rules.dayOffCount }),
          });
        }
      }
    }
    if (input.mode === "month" && rules.dayOffPeriod === "month" && days.every((day) => employedOnDay(person, day)) && mineAll.length > 0) {
      const short = daysOffShort(days, worked, rules.dayOffCount);
      if (short > 0) {
        warnings.push({
          tone: "warning",
          text: t("roster.warnDaysOffMonth", { name: person.name, off: rules.dayOffCount - short, required: rules.dayOffCount }),
        });
      }
    }
    const run = longestRun(dayRange(wideFrom, to), worked);
    if (run >= 7) warnings.push({ tone: "warning", text: t("roster.warnRun", { name: person.name, days: run }) });
    for (const e of mineHere) {
      const kind = myLeave.get(e.day);
      if (kind) {
        warnings.push({
          tone: "warning",
          text: t("roster.warnLeave", { name: person.name, day: input.formatDay(e.day), kind: t(LEAVE_LABEL[kind]) }),
        });
      }
      if (!employedOnDay(person, e.day)) {
        warnings.push({ tone: "danger", text: t("roster.warnNotEmployed", { name: person.name, day: input.formatDay(e.day) }) });
      }
    }
  }

  // Cover: every piece of an opening day that breaks a rule.
  for (const day of days) {
    for (const segment of coverage.get(day)!.segments) {
      if (segment.status === "ok") continue;
      warnings.push({
        tone: segment.status === "under" ? "danger" : "warning",
        text: t("roster.warnSegment", {
          day: input.formatDay(day),
          from: formatClock(segment.start),
          to: formatClock(segment.end),
          problems: segment.problems.map((p) => t(PROBLEM_LABEL[p])).join(", "),
        }),
      });
    }
  }
  warnings.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "danger" ? -1 : 1));

  return {
    from,
    to,
    days,
    setup,
    holidays,
    coverage,
    rows,
    warnings,
    totalExtraCost: round2(totalExtraCost),
    rules,
    hasOpeningHours,
  };
}
