import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { rosterEntries, timeEntries, type TimeEntry } from "@/db/schema";
import { dayInTimezone, zonedDayStart } from "./dates";
import type { PayrollRules } from "./payroll-rules";
import { plusDays, weekStartOf } from "./roster";
import { checkEntry, type EntryCheck, type RosterShift } from "./roster-time";
import { entryMinutes, needsFix } from "./time-clock";

/*
 * Extra time against the roster (Module 4, phase C). Time worked outside the
 * roster is "extra" until a manager reviews it: approved minutes are paid as
 * overtime, the rest is not. Reviewed entries have `otApprovedMinutes` set
 * (0 = reviewed, nothing paid).
 */

type CheckedEntry = Pick<TimeEntry, "id" | "profileId" | "clockIn" | "clockOut" | "breakMinutes" | "outSource">;

/** Each person's shifts from `from` to `to` (every branch: a person can work in two). */
export async function shiftsOf(
  db: DbOrTx,
  pharmacyId: string,
  profileIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, RosterShift[]>> {
  const result = new Map<string, RosterShift[]>();
  if (profileIds.length === 0) return result;
  const rows = await db
    .select({
      profileId: rosterEntries.profileId,
      day: rosterEntries.day,
      startsAt: rosterEntries.startsAt,
      endsAt: rosterEntries.endsAt,
      kind: rosterEntries.kind,
    })
    .from(rosterEntries)
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacyId),
        inArray(rosterEntries.profileId, [...new Set(profileIds)]),
        gte(rosterEntries.day, from),
        lte(rosterEntries.day, to),
      ),
    );
  for (const row of rows) {
    const list = result.get(row.profileId) ?? [];
    list.push(row);
    result.set(row.profileId, list);
  }
  return result;
}

/**
 * Late, early and extra time of each closed entry that does not need fixing.
 * Entries still open, or with a clock-out the app made up, are left out.
 */
export async function entryChecks(
  db: DbOrTx,
  pharmacyId: string,
  entries: readonly CheckedEntry[],
  timeZone: string,
  rules: Pick<PayrollRules, "graceMinutes" | "normalHoursDay" | "breakAfterHours" | "breakMinutes">,
  todayStart: Date,
): Promise<Map<string, EntryCheck>> {
  const result = new Map<string, EntryCheck>();
  const closed = entries.filter((e) => e.clockOut && !needsFix(e, todayStart));
  if (closed.length === 0) return result;
  const days = closed.map((e) => dayInTimezone(e.clockIn, timeZone)).sort();
  const shifts = await shiftsOf(
    db,
    pharmacyId,
    closed.map((e) => e.profileId),
    plusDays(days[0], -1),
    plusDays(days[days.length - 1], 1),
  );
  const normalDay = Math.round(rules.normalHoursDay * 60);
  for (const e of closed) {
    const day = dayInTimezone(e.clockIn, timeZone);
    const near = (shifts.get(e.profileId) ?? []).filter((s) => s.day >= plusDays(day, -1) && s.day <= plusDays(day, 1));
    result.set(
      e.id,
      checkEntry(
        { clockIn: e.clockIn, clockOut: e.clockOut! },
        entryMinutes(e, rules),
        near,
        timeZone,
        rules.graceMinutes,
        normalDay,
      ),
    );
  }
  return result;
}

/** Overtime a manager approved on the person's entries in the week of `day` (all branches). */
export async function approvedOtInWeek(
  db: DbOrTx,
  input: { pharmacyId: string; profileId: string; day: string; timeZone: string; exceptEntryId?: string },
): Promise<number> {
  const from = weekStartOf(input.day);
  const [row] = await db
    .select({ minutes: sql<number>`coalesce(sum(${timeEntries.otApprovedMinutes}), 0)`.mapWith(Number) })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.pharmacyId, input.pharmacyId),
        eq(timeEntries.profileId, input.profileId),
        gte(timeEntries.clockIn, zonedDayStart(from, input.timeZone)),
        lt(timeEntries.clockIn, zonedDayStart(plusDays(from, 7), input.timeZone)),
        isNotNull(timeEntries.otApprovedMinutes),
        input.exceptEntryId ? ne(timeEntries.id, input.exceptEntryId) : undefined,
      ),
    );
  return row?.minutes ?? 0;
}

/** How long unreviewed extra time is chased (older entries belong to a paid month). */
export const OVERTIME_LOOKBACK_DAYS = 35;

/** Per branch, the number of closed entries with extra time nobody has reviewed yet. */
export async function unreviewedOvertime(
  db: DbOrTx,
  pharmacyId: string,
  timeZone: string,
  rules: PayrollRules,
  today: string,
): Promise<Map<string, number>> {
  const todayStart = zonedDayStart(today, timeZone);
  const rows = await db
    .select({
      id: timeEntries.id,
      branchId: timeEntries.branchId,
      profileId: timeEntries.profileId,
      clockIn: timeEntries.clockIn,
      clockOut: timeEntries.clockOut,
      breakMinutes: timeEntries.breakMinutes,
      outSource: timeEntries.outSource,
    })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.pharmacyId, pharmacyId),
        gte(timeEntries.clockIn, zonedDayStart(plusDays(today, -OVERTIME_LOOKBACK_DAYS), timeZone)),
        isNotNull(timeEntries.clockOut),
        isNull(timeEntries.otApprovedMinutes),
      ),
    );
  const checks = await entryChecks(db, pharmacyId, rows, timeZone, rules, todayStart);
  const result = new Map<string, number>();
  for (const row of rows) {
    if ((checks.get(row.id)?.extraMinutes ?? 0) > 0) result.set(row.branchId, (result.get(row.branchId) ?? 0) + 1);
  }
  return result;
}
