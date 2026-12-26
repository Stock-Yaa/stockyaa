import { and, eq, gte, inArray, lte, notInArray } from "drizzle-orm";
import type { DbOrTx, Tx } from "@/db";
import { branches, rosterEntries, type RosterKind } from "@/db/schema";
import type { Translate } from "@/i18n/messages";
import { getPayrollRules } from "./payroll-rules";
import { DAY_MINUTES, clockSpan, hoursText, plusDays, type Span } from "./roster";
import { weekCapMinutes } from "./roster-data";
import { clockTexts, scheduleBreak, type ScheduleRules } from "./schedule";
import { employedOn } from "./time-clock";

/* Changes to the roster: the checks every shift must pass, whoever asks for it. */

export type NewShift = { day: string; startsAt: string; endsAt: string; breakMinutes: number; kind: RosterKind };
export type ShiftOwner = { profileId: string; name: string; weeklyDayOff: number | null };

/** Minutes of a shift relative to midnight of `day` (its own day, or the day before or after). */
function spanOnDay(shift: { day: string; startsAt: string; endsAt: string }, day: string): Span | null {
  const span = clockSpan(shift.startsAt, shift.endsAt);
  if (!span) return null;
  const offset = shift.day === day ? 0 : shift.day < day ? -DAY_MINUTES : DAY_MINUTES;
  return { start: span.start + offset, end: span.end + offset };
}

/** Another shift of the person that overlaps this one, in any branch. */
async function overlapping(
  db: DbOrTx,
  pharmacyId: string,
  profileId: string,
  shift: NewShift,
  exceptIds: readonly string[],
): Promise<{ branchName: string } | null> {
  const rows = await db
    .select({
      day: rosterEntries.day,
      startsAt: rosterEntries.startsAt,
      endsAt: rosterEntries.endsAt,
      branchName: branches.name,
    })
    .from(rosterEntries)
    .innerJoin(branches, eq(branches.id, rosterEntries.branchId))
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacyId),
        eq(rosterEntries.profileId, profileId),
        gte(rosterEntries.day, plusDays(shift.day, -1)),
        lte(rosterEntries.day, plusDays(shift.day, 1)),
        exceptIds.length ? notInArray(rosterEntries.id, [...exceptIds]) : undefined,
      ),
    );
  const mine = spanOnDay(shift, shift.day)!;
  for (const row of rows) {
    const other = spanOnDay(row, shift.day);
    if (other && other.start < mine.end && other.end > mine.start) return { branchName: row.branchName };
  }
  return null;
}

/**
 * Why a shift may not be rostered: the person is not employed that day, has
 * another shift at the time, or would pass the legal limit on overtime and
 * holiday work in the week. Null when it may. `replaceIds` are the shifts it
 * takes the place of.
 */
export async function shiftRefusal(
  db: DbOrTx,
  t: Translate,
  input: { pharmacyId: string; person: ShiftOwner; shift: NewShift; replaceIds: readonly string[] },
): Promise<{ field?: "day" | "startsAt"; message: string } | null> {
  const { pharmacyId, person, shift, replaceIds } = input;
  if (!(await employedOn(db, person.profileId, shift.day))) {
    return { field: "day", message: t("roster.notEmployed", { name: person.name }) };
  }
  const clash = await overlapping(db, pharmacyId, person.profileId, shift, replaceIds);
  if (clash) return { field: "startsAt", message: t("roster.overlaps", { name: person.name, branch: clash.branchName }) };
  // The legal cap on overtime plus holiday work in a week: blocked, not warned.
  const rules = await getPayrollRules(db, pharmacyId);
  const minutes = await weekCapMinutes(db, {
    pharmacyId,
    profileId: person.profileId,
    day: shift.day,
    weeklyDayOff: person.weeklyDayOff,
    rules,
    change: shift,
    replaceIds,
  });
  if (minutes <= rules.otCapWeek * 60) return null;
  return {
    message: t("roster.otCapBlocked", { name: person.name, hours: hoursText(minutes), cap: hoursText(rules.otCapWeek * 60) }),
  };
}

/** A shift of the schedule as the roster stores it: the schedule's break, and holiday work on a day off for pay. */
export function rosterShift(
  day: string,
  span: Span,
  holidayDay: boolean,
  rules: Pick<ScheduleRules, "breakMinutes" | "breakAfterMinutes">,
): NewShift {
  return { day, ...clockTexts(span), breakMinutes: scheduleBreak(span, rules), kind: holidayDay ? "holiday" : "normal" };
}

/** Thrown inside a transaction to undo it and tell the user why. */
export class Refused extends Error {}

/**
 * Gives a person one shift on a day in a branch (or none), in place of what
 * they have there. Throws Refused when the shift may not be rostered.
 */
export async function replaceDay(
  tx: Tx,
  t: Translate,
  input: { pharmacyId: string; branchId: string; userId: string; person: ShiftOwner; day: string; shift: NewShift | null },
): Promise<void> {
  const { pharmacyId, branchId, person, day, shift } = input;
  const old = await tx
    .select({ id: rosterEntries.id })
    .from(rosterEntries)
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacyId),
        eq(rosterEntries.branchId, branchId),
        eq(rosterEntries.profileId, person.profileId),
        eq(rosterEntries.day, day),
      ),
    );
  const ids = old.map((e) => e.id);
  if (shift) {
    const refused = await shiftRefusal(tx, t, { pharmacyId, person, shift, replaceIds: ids });
    if (refused) throw new Refused(refused.message);
  }
  if (ids.length > 0) {
    await tx.delete(rosterEntries).where(and(eq(rosterEntries.pharmacyId, pharmacyId), inArray(rosterEntries.id, ids)));
  }
  if (shift) {
    await tx.insert(rosterEntries).values({ ...shift, pharmacyId, branchId, profileId: person.profileId, createdBy: input.userId });
  }
}
