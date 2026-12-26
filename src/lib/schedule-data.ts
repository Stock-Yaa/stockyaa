import { and, asc, eq, gt, gte, inArray, lt, lte, desc } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  leaveRecords,
  leaveRequests,
  rosterEntries,
  schedules,
  scheduleShifts,
  scheduleWishes,
  shiftRequests,
  type Branch,
  type LeaveKind,
  type LeaveRequest,
  type RosterEntry,
  type Schedule,
  type ScheduleWish,
  type ShiftRequest,
} from "@/db/schema";
import { listBranches } from "./branches";
import { leaveDays } from "./leave";
import { getPayrollRules, type PayrollRules } from "./payroll-rules";
import {
  capMinutes,
  classifyShift,
  clockSpan,
  dayCoverage,
  monthDayList,
  openingOn,
  plusDays,
  weekStartOf,
  workMinutes,
  type ShiftLike,
  type Span,
} from "./roster";
import { dayIssues, type DayIssue } from "./roster-calendar";
import {
  branchRoster,
  branchSetup,
  employedOnDay,
  holidaysBetween,
  isHolidayFor,
  rosterStaff,
  type BranchSetup,
  type RosterStaff,
} from "./roster-data";
import { clockTexts, scheduleBreak, shareOfDaysOff, type ScheduleDay, type SchedulePerson, type ScheduleRules, type WorkPlan } from "./schedule";

/* A branch's schedule for a month, from the database. Server-side. */

/** How the branch's drafts are made: its own settings and the payroll rules. */
export function scheduleRules(
  branch: Pick<Branch, "scheduleMaxRun" | "scheduleBreakMinutes" | "requirePharmacist">,
  payroll: PayrollRules,
  slots: BranchSetup["rules"],
): ScheduleRules {
  return {
    normalDayMinutes: Math.round(payroll.normalHoursDay * 60),
    breakMinutes: branch.scheduleBreakMinutes,
    breakAfterMinutes: payroll.breakAfterHours * 60,
    capWeekMinutes: payroll.otCapWeek * 60,
    maxRun: branch.scheduleMaxRun,
    requirePharmacist: branch.requirePharmacist,
    slots,
  };
}

/** Someone who can be in the branch's schedule. */
export type ScheduleMember = {
  staff: RosterStaff;
  /** Staff profile id, or the key of a user who has none yet. */
  id: string;
  included: boolean;
  wish: ScheduleWish | null;
  requests: LeaveRequest[];
  leave: Map<string, LeaveKind>;
};

export type ScheduleView = {
  month: string;
  /** The days the schedule covers: the month, or what was left of it when the draft was made. */
  from: string;
  to: string;
  schedule: Schedule | null;
  approved: boolean;
  /** A draft was made and not approved yet. */
  hasDraft: boolean;
  /** Wishes, leave or people changed after the draft was made. */
  stale: boolean;
  members: ScheduleMember[];
  /** The people in the draft or the approved schedule (of the draft to come when there is none). */
  people: SchedulePerson[];
  days: ScheduleDay[];
  holidays: Map<string, string>;
  rules: ScheduleRules;
  hasOpeningHours: boolean;
  plan: WorkPlan;
  /** Shifts already in the roster that approving would replace. */
  replaces: number;
  /** What is wrong with the cover of a day, with someone's shifts changed if given. */
  issuesOn: (day: string, change?: { id: string; shift: Span | null }) => DayIssue[];
};

export async function getSchedule(db: DbOrTx, pharmacyId: string, branchId: string, month: string): Promise<Schedule | null> {
  const [row] = await db
    .select()
    .from(schedules)
    .where(and(eq(schedules.pharmacyId, pharmacyId), eq(schedules.branchId, branchId), eq(schedules.month, month)));
  return row ?? null;
}

const RUN_LOOKBACK = 20;

/**
 * `fresh` prepares a new draft: the people now chosen, from today on, instead
 * of what the present draft holds.
 */
export async function loadSchedule(
  db: DbOrTx,
  input: { pharmacyId: string; branch: Branch; month: string; today: string; fresh?: boolean },
): Promise<ScheduleView> {
  const { pharmacyId, branch, month, today } = input;
  const monthDays = monthDayList(month);
  const to = monthDays[monthDays.length - 1];
  const schedule = await getSchedule(db, pharmacyId, branch.id, month);
  const approved = schedule?.status === "approved";
  const hasDraft = !approved && schedule?.builtAt != null && !input.fresh;
  const from = (approved || hasDraft) && schedule?.fromDay ? schedule.fromDay : today > monthDays[0] && today <= to ? today : monthDays[0];

  const branchEntries = await branchRoster(db, pharmacyId, branch.id, plusDays(from, -1), to);
  const here = branchEntries.filter((e) => e.day >= from);
  const builtFor = schedule?.builtFor ?? [];
  const staff = await rosterStaff(db, pharmacyId, branch.id, [...new Set([...builtFor, ...here.map((e) => e.profileId)])]);
  const setup = await branchSetup(db, pharmacyId, branch.id, from, to);
  const payroll = await getPayrollRules(db, pharmacyId);
  const rules = scheduleRules(branch, payroll, setup.rules);
  const weekFrom = weekStartOf(from);
  const weekTo = plusDays(weekStartOf(to), 6);
  const holidays = await holidaysBetween(db, pharmacyId, weekFrom, weekTo);
  const leave = await leaveDays(db, pharmacyId, monthDays[0], to);

  const profileIds = staff.flatMap((s) => (s.profileIdOrNull ? [s.profileIdOrNull] : []));
  const entries: RosterEntry[] = profileIds.length
    ? await db
        .select()
        .from(rosterEntries)
        .where(
          and(
            eq(rosterEntries.pharmacyId, pharmacyId),
            inArray(rosterEntries.profileId, profileIds),
            gte(rosterEntries.day, plusDays(weekFrom, -RUN_LOOKBACK)),
            lte(rosterEntries.day, weekTo),
          ),
        )
    : [];
  const wishes = profileIds.length
    ? await db
        .select()
        .from(scheduleWishes)
        .where(and(eq(scheduleWishes.pharmacyId, pharmacyId), eq(scheduleWishes.month, month), inArray(scheduleWishes.profileId, profileIds)))
    : [];
  const requests = profileIds.length
    ? await db
        .select()
        .from(leaveRequests)
        .where(
          and(
            eq(leaveRequests.pharmacyId, pharmacyId),
            inArray(leaveRequests.profileId, profileIds),
            gte(leaveRequests.startDate, monthDays[0]),
            lte(leaveRequests.startDate, to),
          ),
        )
        .orderBy(asc(leaveRequests.startDate))
    : [];

  // Who is in it: a manager's choice for this month, else for the last one, else
  // the staff and managers whose main branch this is. Owners are left out.
  let chosen = schedule?.people ?? null;
  if (!chosen) {
    const [last] = await db
      .select({ people: schedules.people })
      .from(schedules)
      .where(and(eq(schedules.pharmacyId, pharmacyId), eq(schedules.branchId, branch.id), lt(schedules.month, month)))
      .orderBy(desc(schedules.month))
      .limit(1);
    chosen = last?.people ?? {};
  }
  const onlyBranch = (await listBranches(db, pharmacyId)).filter((b) => b.isActive).length === 1;
  const members: ScheduleMember[] = staff
    .filter((s) => monthDays.some((day) => day >= from && employedOnDay(s, day)) || builtFor.includes(s.profileId))
    .map((s) => ({
      staff: s,
      id: s.profileId,
      included:
        chosen[s.key] ??
        (s.user?.role !== "admin" && (s.mainBranchId === branch.id || (s.mainBranchId === null && onlyBranch))),
      wish: wishes.find((w) => w.profileId === s.profileIdOrNull) ?? null,
      requests: requests.filter((r) => r.profileId === s.profileIdOrNull),
      leave: leave.get(s.profileId) ?? new Map<string, LeaveKind>(),
    }))
    .sort((a, b) => a.staff.order - b.staff.order || a.staff.name.localeCompare(b.staff.name));

  const rostered = new Set(here.map((e) => e.profileId));
  const inPlan = (m: ScheduleMember) =>
    approved ? builtFor.includes(m.id) || rostered.has(m.id) : hasDraft ? builtFor.includes(m.id) : m.included;
  const chosenMembers = members.filter(inPlan);
  const planned = new Set(chosenMembers.map((m) => m.id));

  const range = monthDays.filter((day) => day >= from);
  const byId = new Map(staff.map((s) => [s.profileId, s]));
  const days: ScheduleDay[] = range.map((day) => ({
    day,
    open: openingOn(day, setup.weekly, setup.dates),
    publicHoliday: holidays.has(day),
    others: here
      .filter((e) => e.day === day && !planned.has(e.profileId))
      .flatMap((e) => {
        const span = clockSpan(e.startsAt, e.endsAt);
        const who = byId.get(e.profileId);
        return span && who ? [{ ...span, pharmacist: who.pharmacist, positions: who.positions }] : [];
      }),
  }));

  const people: SchedulePerson[] = chosenMembers.map(({ staff: s, id, wish, leave: onLeave }) => {
    const mine = entries.filter((e) => e.profileId === id);
    const worked = new Set(mine.map((e) => e.day));
    let runBefore = 0;
    while (runBefore < RUN_LOOKBACK && worked.has(plusDays(from, -1 - runBefore))) runBefore += 1;
    const extraBefore = new Map<string, number>();
    for (const e of mine) {
      if (e.day < weekFrom || (e.branchId === branch.id && e.day >= from && e.day <= to)) continue;
      const week = weekStartOf(e.day);
      const extra = capMinutes(classifyShift(e, rules.normalDayMinutes, isHolidayFor(e.day, s.weeklyDayOff, holidays)));
      extraBefore.set(week, (extraBefore.get(week) ?? 0) + extra);
    }
    const employed = range.filter((day) => employedOnDay(s, day)).length;
    return {
      id,
      pharmacist: s.pharmacist,
      positions: s.positions,
      pref: wish?.pref ?? "any",
      otDays: wish?.otDays ?? [],
      wishes: new Set(wish?.daysOff ?? []),
      leave: new Set(onLeave.keys()),
      away: new Set(mine.filter((e) => e.branchId !== branch.id && e.day >= from && e.day <= to).map((e) => e.day)),
      notEmployed: new Set(range.filter((day) => !employedOnDay(s, day))),
      weeklyDayOff: s.weeklyDayOff,
      runBefore,
      daysOff: shareOfDaysOff(branch.scheduleDaysOff, employed, monthDays.length),
      extraBefore,
    };
  });

  const plan = new Map(people.map((p) => [p.id, new Map<string, (Span & { work: number })[]>()]));
  if (approved) {
    for (const e of here) {
      const span = clockSpan(e.startsAt, e.endsAt);
      const mine = plan.get(e.profileId);
      if (span && mine) mine.set(e.day, [...(mine.get(e.day) ?? []), { ...span, work: workMinutes(e) }]);
    }
  } else if (hasDraft && schedule) {
    const shifts = await db.select().from(scheduleShifts).where(eq(scheduleShifts.scheduleId, schedule.id));
    for (const s of shifts) {
      const span = clockSpan(s.startsAt, s.endsAt);
      if (span) plan.get(s.profileId)?.set(s.day, [{ ...span, work: span.end - span.start - scheduleBreak(span, rules) }]);
    }
  }

  let stale = false;
  if (hasDraft && schedule?.builtAt) {
    const builtAt = schedule.builtAt;
    const included = members.filter((m) => m.included);
    stale =
      included.length !== builtFor.length ||
      included.some((m) => !builtFor.includes(m.id) || (m.wish !== null && m.wish.sentAt > builtAt));
    if (!stale && builtFor.length > 0) {
      const [newer] = await db
        .select({ id: leaveRecords.id })
        .from(leaveRecords)
        .where(
          and(
            eq(leaveRecords.pharmacyId, pharmacyId),
            inArray(leaveRecords.profileId, builtFor),
            lte(leaveRecords.startDate, to),
            gte(leaveRecords.endDate, from),
            gt(leaveRecords.createdAt, builtAt),
          ),
        )
        .limit(1);
      stale = newer !== undefined;
    }
  }

  const planPeople = new Map(staff.map((s) => [s.profileId, s]));
  const issuesOn: ScheduleView["issuesOn"] = (day, change) => {
    // People outside the schedule, and night shifts from the day before.
    const shifts: ShiftLike[] = branchEntries.filter((e) => (e.day === day && !planned.has(e.profileId)) || e.day < from);
    for (const [id, mine] of plan) {
      for (const at of [plusDays(day, -1), day]) {
        const spans = change?.id === id && at === day ? (change.shift ? [change.shift] : []) : (mine.get(at) ?? []);
        for (const span of spans) shifts.push({ profileId: id, day: at, ...clockTexts(span) });
      }
    }
    const open = openingOn(day, setup.weekly, setup.dates);
    const cover = dayCoverage({ day, open, shifts, people: planPeople, rules: setup.rules, requirePharmacist: branch.requirePharmacist });
    return dayIssues(cover.segments, open);
  };

  return {
    month,
    from,
    to,
    schedule,
    approved,
    hasDraft,
    stale,
    members,
    people,
    days,
    holidays,
    rules,
    hasOpeningHours: days.some((d) => d.open),
    plan,
    replaces: approved ? 0 : here.filter((e) => planned.has(e.profileId)).length,
    issuesOn,
  };
}

/** Requests to change a shift on a day of the month: of the branch (waiting ones), or of one person (every one). */
export async function monthShiftRequests(
  db: DbOrTx,
  pharmacyId: string,
  month: string,
  whose: { branchId: string } | { profileId: string },
): Promise<ShiftRequest[]> {
  const monthDays = monthDayList(month);
  return db
    .select()
    .from(shiftRequests)
    .where(
      and(
        eq(shiftRequests.pharmacyId, pharmacyId),
        gte(shiftRequests.day, monthDays[0]),
        lte(shiftRequests.day, monthDays[monthDays.length - 1]),
        "branchId" in whose
          ? and(eq(shiftRequests.branchId, whose.branchId), eq(shiftRequests.status, "waiting"))
          : eq(shiftRequests.profileId, whose.profileId),
      ),
    )
    .orderBy(asc(shiftRequests.day), asc(shiftRequests.createdAt));
}
