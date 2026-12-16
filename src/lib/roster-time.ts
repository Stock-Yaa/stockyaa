import type { RosterKind } from "@/db/schema";
import { dayInTimezone, zonedDateTime } from "./dates";
import { DAY_MINUTES, clockSpan, formatClock, plusDays } from "./roster";

/*
 * Actual hours against the roster (Module 4, phase C): late arrival, early
 * leave and extra time. Pay is based on actual hours; extra time outside
 * the roster is only paid as overtime once a manager approves it. Time in a
 * planned-overtime shift was approved when it was planned.
 */

export type RosterShift = { day: string; startsAt: string; endsAt: string; kind: RosterKind };

type Interval = { start: number; end: number; kind: RosterKind };

/** A shift's start and end as instants in the pharmacy's time zone. */
export function shiftInstants(shift: Pick<RosterShift, "day" | "startsAt" | "endsAt">, timeZone: string): { start: Date; end: Date } | null {
  const span = clockSpan(shift.startsAt, shift.endsAt);
  if (!span) return null;
  const at = (minutes: number) => {
    const day = plusDays(shift.day, Math.floor(minutes / DAY_MINUTES));
    return zonedDateTime(`${day}T${formatClock(minutes)}`, timeZone);
  };
  const start = at(span.start);
  const end = at(span.end);
  return start && end ? { start, end } : null;
}

/** Minutes of [start, end) covered by the union of `intervals`. */
function coveredMinutes(start: number, end: number, intervals: readonly Interval[]): number {
  const pieces = intervals
    .map((i) => ({ start: Math.max(start, i.start), end: Math.min(end, i.end) }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start);
  let total = 0;
  let reach = start;
  for (const piece of pieces) {
    const from = Math.max(piece.start, reach);
    if (piece.end > from) {
      total += piece.end - from;
      reach = piece.end;
    }
  }
  return Math.round(total / 60_000);
}

export type EntryCheck = {
  rostered: boolean;
  lateMinutes: number;
  earlyMinutes: number;
  /** Worked outside the roster (beyond the normal day when not rostered at all); to approve. */
  extraMinutes: number;
  /** Worked inside planned-overtime shifts (already approved). */
  plannedOtMinutes: number;
};

/**
 * Compares a closed time entry with the person's shifts. Late and early are
 * logged past the grace minutes; extra time shorter than the grace is ignored.
 * `shifts` are the person's shifts around the entry (the day before to the day after).
 */
export function checkEntry(
  entry: { clockIn: Date; clockOut: Date },
  paidMinutes: number,
  shifts: readonly RosterShift[],
  timeZone: string,
  graceMinutes: number,
  normalDayMinutes: number,
): EntryCheck {
  const inAt = entry.clockIn.getTime();
  const outAt = entry.clockOut.getTime();
  const day = dayInTimezone(entry.clockIn, timeZone);
  const intervals: Interval[] = shifts.flatMap((shift) => {
    const at = shiftInstants(shift, timeZone);
    return at ? [{ start: at.start.getTime(), end: at.end.getTime(), kind: shift.kind }] : [];
  });
  // The shifts of this entry: those it overlaps, or that start on its day.
  const mine = intervals.filter(
    (i, index) => (i.start < outAt && i.end > inAt) || shifts[index]?.day === day,
  );
  const result: EntryCheck = { rostered: mine.length > 0, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0, plannedOtMinutes: 0 };

  if (mine.length === 0) {
    const beyond = paidMinutes - normalDayMinutes;
    result.extraMinutes = beyond > graceMinutes ? beyond : 0;
    return result;
  }
  const firstStart = Math.min(...mine.map((i) => i.start));
  const lastEnd = Math.max(...mine.map((i) => i.end));
  const late = Math.round((inAt - firstStart) / 60_000);
  const early = Math.round((lastEnd - outAt) / 60_000);
  result.lateMinutes = late > graceMinutes ? late : 0;
  result.earlyMinutes = early > graceMinutes ? early : 0;

  const worked = Math.round((outAt - inAt) / 60_000);
  const inside = coveredMinutes(inAt, outAt, mine);
  const outside = Math.min(worked - inside, paidMinutes);
  result.extraMinutes = outside > graceMinutes ? outside : 0;
  result.plannedOtMinutes = coveredMinutes(
    inAt,
    outAt,
    mine.filter((i) => i.kind === "planned_ot"),
  );
  return result;
}
