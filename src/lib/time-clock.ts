import { compare } from "bcryptjs";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  staffEmployments,
  staffProfiles,
  timeEntries,
  users,
  type Branch,
  type ClockSource,
  type TimeEntry,
} from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { type BranchScope, inScope } from "./branches";
import { monthDays } from "./commission";
import { isUniqueViolation } from "./db-error";
import { zonedDayStart, zonedRange } from "./dates";
import type { PayrollRules } from "./payroll-rules";
import { endDuty, startDuty } from "./pharmacist-duty";
import { LOCK_MINUTES, MAX_FAILURES, checkPin, pinField } from "./pin";
import { now } from "./time";

/*
 * Time clock (Module 4, phase B). Pay is based on these actual hours, not on
 * the roster. Anyone clocks in with their own login (on their phone) or with
 * their PIN at the shop's device; someone without a login has a PIN on their
 * staff profile. A person is clocked in at most once at a time, in one branch.
 *
 * Module 5 (pharmacist on duty) starts and ends its duty session through
 * clockIn / clockOut below: there is one clock, not two.
 */

export type BreakRules = Pick<PayrollRules, "breakAfterHours" | "breakMinutes">;

/**
 * Paid minutes of a span of `spanMinutes`. `breakMinutes` is the break a
 * manager entered; without one, the rule applies: past `breakAfterHours`,
 * the unpaid break is taken off, but never below `breakAfterHours` itself
 * (5 h 30 min at work is 5 h paid, not 4 h 30 min).
 */
export function paidMinutes(spanMinutes: number, breakMinutes: number | null, rules: BreakRules): number {
  const span = Math.max(0, Math.floor(spanMinutes));
  if (breakMinutes !== null) return Math.max(0, span - breakMinutes);
  const threshold = rules.breakAfterHours * 60;
  if (span <= threshold) return span;
  return Math.max(threshold, span - rules.breakMinutes);
}

/** Paid minutes of a closed entry; 0 while it is open. */
export function entryMinutes(
  entry: Pick<TimeEntry, "clockIn" | "clockOut" | "breakMinutes">,
  rules: BreakRules,
): number {
  if (!entry.clockOut) return 0;
  return paidMinutes((entry.clockOut.getTime() - entry.clockIn.getTime()) / 60000, entry.breakMinutes, rules);
}

/**
 * An entry a manager must fix: still open from an earlier day, or closed by
 * the app because the person clocked in again (its clock-out is not real).
 */
export function needsFix(entry: Pick<TimeEntry, "clockIn" | "clockOut" | "outSource">, todayStart: Date): boolean {
  if (entry.outSource === "auto") return true;
  return entry.clockOut === null && entry.clockIn < todayStart;
}

/** The staff profile of a user, made the first time it is needed. */
export async function profileForUser(
  db: DbOrTx,
  pharmacyId: string,
  user: { id: string; name: string },
): Promise<string> {
  await db
    .insert(staffProfiles)
    .values({ pharmacyId, userId: user.id, name: user.name })
    .onConflictDoNothing({ target: staffProfiles.userId });
  const [row] = await db
    .select({ id: staffProfiles.id })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.userId, user.id), eq(staffProfiles.pharmacyId, pharmacyId)));
  if (!row) throw new Error("staff profile of another pharmacy");
  return row.id;
}

/** The person's open entry, if they are clocked in. */
export async function openEntryOf(db: DbOrTx, pharmacyId: string, profileId: string): Promise<TimeEntry | null> {
  const [entry] = await db
    .select()
    .from(timeEntries)
    .where(
      and(eq(timeEntries.pharmacyId, pharmacyId), eq(timeEntries.profileId, profileId), isNull(timeEntries.clockOut)),
    )
    .for("update");
  return entry ?? null;
}

export type ClockResult =
  | { ok: true; entry: TimeEntry }
  | { ok: false; error: MessageKey };

/**
 * Clocks a person in at `branchId`. Already clocked in today: refused. An
 * entry left open on an earlier day is closed by the app (marked "auto",
 * paid nothing) so a manager sets the real time; the new day starts clean.
 */
export async function clockIn(
  tx: DbOrTx,
  input: {
    pharmacyId: string;
    branchId: string;
    profileId: string;
    source: ClockSource;
    by: string | null;
    timeZone: string;
    at?: Date;
  },
): Promise<ClockResult> {
  const at = input.at ?? now();
  const open = await openEntryOf(tx, input.pharmacyId, input.profileId);
  if (open) {
    const todayStart = zonedDayStart(dayOf(at, input.timeZone), input.timeZone);
    if (open.clockIn >= todayStart) return { ok: false, error: "timeClock.alreadyIn" };
    await tx
      .update(timeEntries)
      .set({ clockOut: open.clockIn, outSource: "auto" })
      .where(eq(timeEntries.id, open.id));
  }
  const [entry] = await tx
    .insert(timeEntries)
    .values({
      pharmacyId: input.pharmacyId,
      branchId: input.branchId,
      profileId: input.profileId,
      clockIn: at,
      inSource: input.source,
      createdBy: input.by,
    })
    .returning();
  // A pharmacist who clocks in is on duty in that branch.
  const userId = await userOfProfile(tx, input.profileId);
  if (userId) {
    await startDuty(tx, {
      pharmacyId: input.pharmacyId,
      branchId: input.branchId,
      userId,
      timeZone: input.timeZone,
      at,
    });
  }
  return { ok: true, entry };
}

async function userOfProfile(tx: DbOrTx, profileId: string): Promise<string | null> {
  const [row] = await tx
    .select({ userId: staffProfiles.userId })
    .from(staffProfiles)
    .where(eq(staffProfiles.id, profileId))
    .limit(1);
  return row?.userId ?? null;
}

/** Clocks a person out of their open entry (in whichever branch it is). */
export async function clockOut(
  tx: DbOrTx,
  input: { pharmacyId: string; profileId: string; source: ClockSource; at?: Date },
): Promise<ClockResult> {
  const open = await openEntryOf(tx, input.pharmacyId, input.profileId);
  if (!open) return { ok: false, error: "timeClock.notIn" };
  const at = input.at ?? now();
  const [entry] = await tx
    .update(timeEntries)
    .set({ clockOut: at < open.clockIn ? open.clockIn : at, outSource: input.source })
    .where(eq(timeEntries.id, open.id))
    .returning();
  // Clocking out ends a pharmacist's duty everywhere.
  const userId = await userOfProfile(tx, input.profileId);
  if (userId) await endDuty(tx, { pharmacyId: input.pharmacyId, userId, how: "clock", at });
  return { ok: true, entry };
}

function dayOf(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    instant,
  );
}

/** A person at the clock: a user ("u:<id>") or someone without a login ("p:<profile id>"). */
export type PersonKey = `u:${string}` | `p:${string}`;

export function parsePersonKey(value: unknown): { kind: "user" | "profile"; id: string } | null {
  if (typeof value !== "string") return null;
  const match = /^([up]):([0-9a-f-]{36})$/i.exec(value);
  if (!match) return null;
  return { kind: match[1] === "u" ? "user" : "profile", id: match[2] };
}

/**
 * True when the person may clock in on `day`: no employment recorded yet
 * (not set up), or a period that covers the day.
 */
export async function employedOn(db: DbOrTx, profileId: string, day: string): Promise<boolean> {
  const periods = await db
    .select({ start: staffEmployments.startDate, end: staffEmployments.endDate })
    .from(staffEmployments)
    .where(eq(staffEmployments.profileId, profileId));
  return periods.length === 0 || periods.some((p) => p.start <= day && (p.end === null || p.end >= day));
}

export type ClockPinCheck =
  | { ok: true; profileId: string; name: string; userId: string | null }
  | { ok: false; error: MessageKey };

/**
 * Checks the PIN of a person clocking in or out at the shop's device. A user
 * uses their own PIN (and must work in the branch); someone without a login
 * uses the PIN on their profile, with the same lock after wrong tries.
 */
export async function checkClockPin(
  db: DbOrTx,
  input: { pharmacyId: string; person: string; pin: string; branch: Pick<Branch, "id">; day: string },
): Promise<ClockPinCheck> {
  const person = parsePersonKey(input.person);
  if (!person) return { ok: false, error: "cashDrawer.pinUserNotFound" };

  if (person.kind === "user") {
    const pin = await checkPin(db, { pharmacyId: input.pharmacyId, userId: person.id, pin: input.pin, branch: input.branch });
    if (!pin.ok) return pin;
    const profileId = await profileForUser(db, input.pharmacyId, pin.user);
    if (!(await employedOn(db, profileId, input.day))) return { ok: false, error: "timeClock.notEmployed" };
    return { ok: true, profileId, name: pin.user.name, userId: pin.user.id };
  }

  if (!pinField.safeParse(input.pin).success) return { ok: false, error: "cashDrawer.pinWrong" };
  const [profile] = await db
    .select()
    .from(staffProfiles)
    .where(
      and(
        eq(staffProfiles.id, person.id),
        eq(staffProfiles.pharmacyId, input.pharmacyId),
        isNull(staffProfiles.userId),
        or(isNull(staffProfiles.branchId), eq(staffProfiles.branchId, input.branch.id)),
      ),
    );
  if (!profile) return { ok: false, error: "cashDrawer.pinUserNotFound" };
  if (!profile.pinHash) return { ok: false, error: "cashDrawer.pinNotSet" };
  if (profile.pinLockedUntil && profile.pinLockedUntil > now()) return { ok: false, error: "cashDrawer.pinLocked" };
  if (await compare(input.pin, profile.pinHash)) {
    if (profile.pinFailures > 0 || profile.pinLockedUntil) {
      await db
        .update(staffProfiles)
        .set({ pinFailures: 0, pinLockedUntil: null })
        .where(eq(staffProfiles.id, profile.id));
    }
    if (!(await employedOn(db, profile.id, input.day))) return { ok: false, error: "timeClock.notEmployed" };
    return { ok: true, profileId: profile.id, name: profile.name, userId: null };
  }
  const [after] = await db
    .update(staffProfiles)
    .set({ pinFailures: sql`${staffProfiles.pinFailures} + 1` })
    .where(eq(staffProfiles.id, profile.id))
    .returning({ failures: staffProfiles.pinFailures });
  if (after && after.failures >= MAX_FAILURES) {
    await db
      .update(staffProfiles)
      .set({ pinFailures: 0, pinLockedUntil: sql`now() + make_interval(mins => ${LOCK_MINUTES})` })
      .where(eq(staffProfiles.id, profile.id));
    return { ok: false, error: "cashDrawer.pinLocked" };
  }
  return { ok: false, error: "cashDrawer.pinWrong" };
}

export type ClockPerson = {
  key: PersonKey;
  name: string;
  hasPin: boolean;
  /** Clocked in since, and where; null when out. */
  inSince: Date | null;
  inBranchId: string | null;
};

/**
 * Everyone who can clock in at the branch on `day`: its users (and the
 * admins), and the people without a login of the branch or of no branch,
 * leaving out those whose employment has ended.
 */
export async function clockPeople(
  db: DbOrTx,
  pharmacyId: string,
  branch: Pick<Branch, "id">,
  day: string,
): Promise<ClockPerson[]> {
  const people = await db
    .select({ id: users.id, name: users.name, hasPin: sql<boolean>`${users.pinHash} is not null` })
    .from(users)
    .where(
      and(
        eq(users.pharmacyId, pharmacyId),
        eq(users.isActive, true),
        ne(users.role, "superadmin"),
        or(eq(users.role, "admin"), eq(users.branchId, branch.id)),
      ),
    )
    .orderBy(asc(users.name));
  const loginless = await db
    .select({ id: staffProfiles.id, name: staffProfiles.name, hasPin: sql<boolean>`${staffProfiles.pinHash} is not null` })
    .from(staffProfiles)
    .where(
      and(
        eq(staffProfiles.pharmacyId, pharmacyId),
        isNull(staffProfiles.userId),
        or(isNull(staffProfiles.branchId), eq(staffProfiles.branchId, branch.id)),
      ),
    )
    .orderBy(asc(staffProfiles.name));
  const profiles = await db
    .select({ id: staffProfiles.id, userId: staffProfiles.userId })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.pharmacyId, pharmacyId), isNotNull(staffProfiles.userId)));
  const profileOfUser = new Map(profiles.map((p) => [p.userId!, p.id]));
  const profileIds = [...profiles.map((p) => p.id), ...loginless.map((p) => p.id)];

  const [open, periods] = profileIds.length
    ? [
        await db
          .select({ profileId: timeEntries.profileId, clockIn: timeEntries.clockIn, branchId: timeEntries.branchId })
          .from(timeEntries)
          .where(and(eq(timeEntries.pharmacyId, pharmacyId), isNull(timeEntries.clockOut))),
        await db
          .select({ profileId: staffEmployments.profileId, start: staffEmployments.startDate, end: staffEmployments.endDate })
          .from(staffEmployments)
          .where(and(eq(staffEmployments.pharmacyId, pharmacyId), inArray(staffEmployments.profileId, profileIds))),
      ]
    : [[], []];
  const openOf = new Map(open.map((o) => [o.profileId, o]));
  const employed = (profileId: string | undefined) => {
    if (!profileId) return true;
    const mine = periods.filter((p) => p.profileId === profileId);
    return mine.length === 0 || mine.some((p) => p.start <= day && (p.end === null || p.end >= day));
  };

  const result: ClockPerson[] = [];
  for (const u of people) {
    const profileId = profileOfUser.get(u.id);
    if (!employed(profileId)) continue;
    const o = profileId ? openOf.get(profileId) : undefined;
    result.push({ key: `u:${u.id}`, name: u.name, hasPin: u.hasPin, inSince: o?.clockIn ?? null, inBranchId: o?.branchId ?? null });
  }
  for (const p of loginless) {
    if (!employed(p.id)) continue;
    const o = openOf.get(p.id);
    result.push({ key: `p:${p.id}`, name: p.name, hasPin: p.hasPin, inSince: o?.clockIn ?? null, inBranchId: o?.branchId ?? null });
  }
  return result;
}

export type HoursRow = { profileId: string; branchId: string; minutes: number; entries: number; toFix: number };

/**
 * Paid minutes in the month per person and branch, by clock-in day in the
 * pharmacy's time zone. Entries still open count nothing (and to fix, when
 * from an earlier day).
 */
export async function monthHours(
  db: DbOrTx,
  scope: BranchScope,
  month: string,
  timeZone: string,
  rules: BreakRules,
): Promise<HoursRow[]> {
  const { from, to } = monthDays(month);
  const { start, end } = zonedRange(from, to, timeZone);
  const rows = await db
    .select({
      profileId: timeEntries.profileId,
      branchId: timeEntries.branchId,
      clockIn: timeEntries.clockIn,
      clockOut: timeEntries.clockOut,
      outSource: timeEntries.outSource,
      breakMinutes: timeEntries.breakMinutes,
    })
    .from(timeEntries)
    .where(and(inScope(timeEntries, scope), gte(timeEntries.clockIn, start), lt(timeEntries.clockIn, end)));
  const todayStart = zonedDayStart(dayOf(now(), timeZone), timeZone);
  const byKey = new Map<string, HoursRow>();
  for (const row of rows) {
    const key = `${row.profileId}:${row.branchId}`;
    const line = byKey.get(key) ?? { profileId: row.profileId, branchId: row.branchId, minutes: 0, entries: 0, toFix: 0 };
    line.entries += 1;
    if (needsFix(row, todayStart)) line.toFix += 1;
    else line.minutes += entryMinutes(row, rules);
    byKey.set(key, line);
  }
  return [...byKey.values()];
}

/**
 * Entries a manager must fix, for the notification scan: still open from an
 * earlier day, or closed by the app. With the person's name and clock-in day.
 */
export async function missedClockOuts(
  db: DbOrTx,
  pharmacyId: string,
  timeZone: string,
): Promise<{ id: string; branchId: string; name: string; day: string }[]> {
  const todayStart = zonedDayStart(dayOf(now(), timeZone), timeZone);
  const rows = await db
    .select({
      id: timeEntries.id,
      branchId: timeEntries.branchId,
      clockIn: timeEntries.clockIn,
      profileName: staffProfiles.name,
      userName: users.name,
    })
    .from(timeEntries)
    .innerJoin(staffProfiles, eq(staffProfiles.id, timeEntries.profileId))
    .leftJoin(users, eq(users.id, staffProfiles.userId))
    .where(
      and(
        eq(timeEntries.pharmacyId, pharmacyId),
        or(
          eq(timeEntries.outSource, "auto"),
          and(isNull(timeEntries.clockOut), lt(timeEntries.clockIn, todayStart)),
        ),
      ),
    );
  return rows.map((r) => ({ id: r.id, branchId: r.branchId, name: r.userName ?? r.profileName, day: dayOf(r.clockIn, timeZone) }));
}

/**
 * The "clock in / out too" shortcut of the cash drawer, for a user whose PIN
 * the drawer has just checked. Already in (or already out): nothing happens.
 * Returns the entry when the clock changed.
 */
export async function clockWithDrawer(
  db: DbOrTx,
  input: {
    pharmacyId: string;
    branchId: string;
    timeZone: string;
    user: { id: string; name: string };
    direction: "in" | "out";
    by: string;
  },
): Promise<TimeEntry | null> {
  const profileId = await profileForUser(db, input.pharmacyId, input.user);
  const day = dayOf(now(), input.timeZone);
  if (input.direction === "in" && !(await employedOn(db, profileId, day))) return null;
  try {
    return await db.transaction(async (tx) => {
      if (input.direction === "out") {
        const open = await openEntryOf(tx, input.pharmacyId, profileId);
        // Only today's entry: an older one is a missed clock-out for a manager.
        if (!open || open.clockIn < zonedDayStart(day, input.timeZone)) return null;
        const out = await clockOut(tx, { pharmacyId: input.pharmacyId, profileId, source: "drawer" });
        return out.ok ? out.entry : null;
      }
      const result = await clockIn(tx, {
        pharmacyId: input.pharmacyId,
        branchId: input.branchId,
        profileId,
        source: "drawer",
        by: input.by,
        timeZone: input.timeZone,
      });
      return result.ok ? result.entry : null;
    });
  } catch (error) {
    // Another device clocked the same person in at that moment: nothing to do.
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}
