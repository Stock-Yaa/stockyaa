import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { rosterEntries, type Branch, type LeaveKind, type RosterEntry } from "@/db/schema";
import type { Translate } from "@/i18n/messages";
import type { Format } from "@/lib/format";
import { leaveDays } from "@/lib/leave";
import { getPayrollRules, type PayrollRules } from "@/lib/payroll-rules";
import {
  addPay,
  capMinutes,
  classifyShift,
  clockSpan,
  dayCoverage,
  daysOffShort,
  extraCost,
  hourlyRateOf,
  hoursText,
  longestRun,
  NO_PAY,
  openingOn,
  plusDays,
  rowOn,
  weekStartOf,
  workMinutes,
  type DayCoverage,
} from "@/lib/roster";
import {
  dayIssues,
  dayListText,
  groupIssues,
  isEmptyDay,
  issueState,
  personColors,
  problemText,
  spanText,
  type CalendarDay,
  type CalendarShift,
} from "@/lib/roster-calendar";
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

/** One line of "To check". Days with the same problem are one line. */
export type CheckItem = {
  /** past: grey, nothing left to fix. later: grey, not planned yet. */
  tone: "danger" | "warning" | "past" | "later";
  text: string;
  /** The first day and time to fill. */
  fill?: { day: string; start: number; end: number; more: boolean };
};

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
  /** The calendar: whole weeks around the period. */
  calendar: CalendarDay[];
  colors: Map<string, number>;
  checks: CheckItem[];
  totalExtraCost: number;
  rules: PayrollRules;
  hasOpeningHours: boolean;
};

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
    today: string;
    t: Translate;
    f: Format;
  },
): Promise<RosterView> {
  const { pharmacyId, branch, from, to, today, t } = input;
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

  // Warnings about people: the same one on several days (or weeks) is one line.
  const notes = new Map<string, { tone: "danger" | "warning"; past: boolean; days: string[]; text: (days: string) => string }>();
  const note = (tone: "danger" | "warning", key: string, day: string, past: boolean, text: (days: string) => string) => {
    const id = `${tone}|${past}|${key}`;
    const found = notes.get(id);
    if (found) found.days.push(day);
    else notes.set(id, { tone, past, days: [day], text });
  };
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
      else if (cost !== null) cost += extraCost(extra, pay.payType, hourlyRateOf(pay.payType, pay.amount, rules), rules, rowOn(person.ot, e.day));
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
      const past = weekDays[6] < today;
      if (minutes > rules.otCapWeek * 60) {
        note("danger", `cap|${person.key}|${minutes}`, week, past, (weeks) =>
          t("roster.warnOtCap", { name: person.name, hours: hoursText(minutes), cap: hoursText(rules.otCapWeek * 60), weeks }),
        );
      }
      const employedAllWeek = weekDays.every((day) => employedOnDay(person, day));
      if (rules.dayOffPeriod === "week" && employedAllWeek && weekDays.some((day) => worked.has(day))) {
        const short = daysOffShort(weekDays, worked, rules.dayOffCount);
        if (short > 0) {
          note("warning", `week|${person.key}|${short}`, week, past, (weeks) =>
            t("roster.warnDaysOffWeek", { name: person.name, off: rules.dayOffCount - short, required: rules.dayOffCount, weeks }),
          );
        }
      }
    }
    if (input.mode === "month" && rules.dayOffPeriod === "month" && days.every((day) => employedOnDay(person, day)) && mineAll.length > 0) {
      const short = daysOffShort(days, worked, rules.dayOffCount);
      if (short > 0) {
        note("warning", `month|${person.key}`, from, to < today, () =>
          t("roster.warnDaysOffMonth", { name: person.name, off: rules.dayOffCount - short, required: rules.dayOffCount }),
        );
      }
    }
    const run = longestRun(dayRange(wideFrom, to), worked);
    if (run >= 7) note("warning", `run|${person.key}`, from, to < today, () => t("roster.warnRun", { name: person.name, days: run }));
    for (const e of mineHere) {
      const kind = myLeave.get(e.day);
      if (kind) {
        note("warning", `leave|${person.key}|${kind}`, e.day, e.day < today, (day) =>
          t("roster.warnLeave", { name: person.name, day, kind: t(LEAVE_LABEL[kind]) }),
        );
      }
      if (!employedOnDay(person, e.day)) {
        note("danger", `employed|${person.key}`, e.day, e.day < today, (day) => t("roster.warnNotEmployed", { name: person.name, day }));
      }
    }
  }

  // The calendar: whole weeks, the days of other months without their shifts.
  const colors = personColors(rows.map((row) => ({ key: row.person.key, order: row.person.order })));
  const calendar: CalendarDay[] = dayRange(weekStartOf(from), plusDays(weekStartOf(to), 6)).map((day) => {
    const cover = coverage.get(day);
    const base = { day, holiday: holidays.get(day) ?? null };
    if (!cover) return { ...base, inside: false, open: null, closed: false, shifts: [], leave: [], issues: [], off: [] };
    const shifts: CalendarShift[] = [];
    const leaves: CalendarDay["leave"] = [];
    const off: CalendarDay["off"] = [];
    for (const { person, shifts: byDay, leave: onLeave } of rows) {
      const who = { person: person.key, title: person.name, color: colors.get(person.key)! };
      const mine = byDay.get(day) ?? [];
      for (const e of mine) shifts.push(calendarShift(e, who));
      const kind = onLeave.get(day);
      if (kind) leaves.push({ ...who, kind });
      else if (mine.length === 0 && employedOnDay(person, day)) off.push({ person: person.key, title: person.name });
    }
    shifts.sort((x, y) => x.start - y.start || x.end - y.end);
    return {
      ...base,
      inside: true,
      open: cover.open,
      closed: hasOpeningHours && !cover.open,
      shifts,
      leave: leaves,
      issues: dayIssues(cover.segments, cover.open).map((issue) => ({ ...issue, state: issueState(day, issue, today) })),
      off,
    };
  });

  const list = (listed: readonly string[]) => dayListText(listed, input.f.dayShort, t);
  const checks: CheckItem[] = groupIssues(calendar).map(({ issue, days: listed }): CheckItem => {
    if (issue.state === "later") return { tone: "later", text: t("roster.checkLater", { days: list(listed) }) };
    if (issue.state === "past" && isEmptyDay(issue)) return { tone: "past", text: t("roster.checkPastEmpty", { days: list(listed) }) };
    const text = t("roster.warnSegment", { days: list(listed), time: spanText(issue), problems: problemText(issue.problems, t) });
    if (issue.state === "past") return { tone: "past", text: t("roster.checkPast", { text }) };
    if (issue.over) return { tone: "warning", text };
    return { tone: "danger", text, fill: { day: listed[0], start: issue.start, end: issue.end, more: listed.length > 1 } };
  });
  for (const n of notes.values()) {
    const text = n.text(list(n.days));
    checks.push(n.past ? { tone: "past", text: t("roster.checkPast", { text }) } : { tone: n.tone, text });
  }
  const rank = { danger: 0, warning: 1, later: 2, past: 3 };
  checks.sort((x, y) => rank[x.tone] - rank[y.tone] || (x.fill?.day ?? "9").localeCompare(y.fill?.day ?? "9"));

  return {
    from,
    to,
    days,
    setup,
    holidays,
    coverage,
    rows,
    calendar,
    colors,
    checks,
    totalExtraCost: round2(totalExtraCost),
    rules,
    hasOpeningHours,
  };
}

/** A roster entry as the calendar shows it. */
export function calendarShift(
  entry: Pick<RosterEntry, "id" | "day" | "startsAt" | "endsAt" | "breakMinutes" | "kind" | "note">,
  who: { person: string; title: string; color: number },
): CalendarShift {
  const span = clockSpan(entry.startsAt, entry.endsAt) ?? { start: 0, end: 0 };
  return {
    ...who,
    ...span,
    id: entry.id,
    day: entry.day,
    startsAt: entry.startsAt,
    endsAt: entry.endsAt,
    breakMinutes: entry.breakMinutes,
    workMinutes: workMinutes(entry),
    kind: entry.kind,
    note: entry.note,
  };
}
