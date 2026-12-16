import { and, desc, eq, gte, isNull, lt, ne, isNotNull } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  branches,
  pharmacistLockChanges,
  pharmacistSessions,
  users,
  type DutyEndReason,
  type LegalClass,
} from "@/db/schema";
import { addDays, dayInTimezone, zonedDayStart } from "./dates";
import { PHARMACIST_CLASSES } from "./legal-class-labels";
import { now } from "./time";

/*
 * Pharmacist on duty (Module 5, section 6). Thai law forbids selling dangerous
 * and specially controlled drugs while the pharmacist is away. A branch is
 * "covered" while at least one pharmacist (a user with a licence number) has a
 * duty session open in it that started today. Clocking in starts a session
 * and clocking out ends it (see time-clock.ts); a pharmacist can also step out
 * and come back without clocking out. Who is at the till does not matter.
 */

/** A user with a licence number is a pharmacist. */
export function isPharmacist(user: { pharmacistLicense: string | null }): boolean {
  return Boolean(user.pharmacistLicense?.trim());
}

/** Classes the lock refuses while no pharmacist is on duty. */
export function isLockedClass(legalClass: LegalClass): boolean {
  return PHARMACIST_CLASSES.includes(legalClass);
}

export type OnDutyPharmacist = {
  sessionId: string;
  userId: string;
  name: string;
  license: string;
  startedAt: Date;
};

function todayStart(timeZone: string, at: Date): Date {
  return zonedDayStart(dayInTimezone(at, timeZone), timeZone);
}

/**
 * Pharmacists on duty in a branch now, the most recently started first. A
 * session left open from an earlier day does not count, nor does a user who
 * lost their licence or was deactivated.
 */
export async function pharmacistsOnDuty(
  db: DbOrTx,
  input: { pharmacyId: string; branchId: string; timeZone: string; at?: Date },
): Promise<OnDutyPharmacist[]> {
  const at = input.at ?? now();
  const rows = await db
    .select({
      sessionId: pharmacistSessions.id,
      userId: users.id,
      name: users.name,
      license: users.pharmacistLicense,
      startedAt: pharmacistSessions.startedAt,
    })
    .from(pharmacistSessions)
    .innerJoin(users, eq(users.id, pharmacistSessions.userId))
    .where(
      and(
        eq(pharmacistSessions.pharmacyId, input.pharmacyId),
        eq(pharmacistSessions.branchId, input.branchId),
        isNull(pharmacistSessions.endedAt),
        gte(pharmacistSessions.startedAt, todayStart(input.timeZone, at)),
        eq(users.pharmacyId, input.pharmacyId),
        eq(users.isActive, true),
        isNotNull(users.pharmacistLicense),
        ne(users.pharmacistLicense, ""),
      ),
    )
    .orderBy(desc(pharmacistSessions.startedAt));
  return rows.map((r) => ({ ...r, license: r.license ?? "" }));
}

/**
 * Starts a duty session for a pharmacist in a branch. Does nothing when one is
 * already open there today; an open one from an earlier day is closed first.
 * Returns false when the user is not a pharmacist.
 */
export async function startDuty(
  tx: DbOrTx,
  input: { pharmacyId: string; branchId: string; userId: string; timeZone: string; at?: Date },
): Promise<boolean> {
  const at = input.at ?? now();
  const [user] = await tx
    .select({ pharmacistLicense: users.pharmacistLicense })
    .from(users)
    .where(and(eq(users.id, input.userId), eq(users.pharmacyId, input.pharmacyId)))
    .limit(1);
  if (!user || !isPharmacist(user)) return false;
  await closeStaleSessions(tx, input.pharmacyId, input.timeZone, at);
  await tx
    .insert(pharmacistSessions)
    .values({
      pharmacyId: input.pharmacyId,
      branchId: input.branchId,
      userId: input.userId,
      startedAt: at,
    })
    .onConflictDoNothing();
  return true;
}

/**
 * Ends a pharmacist's open duty sessions: in one branch, or (no branchId) in
 * every branch. Returns how many were ended.
 */
export async function endDuty(
  tx: DbOrTx,
  input: {
    pharmacyId: string;
    userId: string;
    how: DutyEndReason;
    by?: string | null;
    branchId?: string;
    at?: Date;
  },
): Promise<number> {
  const ended = await tx
    .update(pharmacistSessions)
    .set({ endedAt: input.at ?? now(), endedHow: input.how, endedBy: input.by ?? null })
    .where(
      and(
        eq(pharmacistSessions.pharmacyId, input.pharmacyId),
        eq(pharmacistSessions.userId, input.userId),
        input.branchId ? eq(pharmacistSessions.branchId, input.branchId) : undefined,
        isNull(pharmacistSessions.endedAt),
      ),
    )
    .returning({ id: pharmacistSessions.id });
  return ended.length;
}

/**
 * Closes sessions left open from an earlier day, at the start of the day after
 * they began, so the history shows them as ended automatically.
 */
export async function closeStaleSessions(
  db: DbOrTx,
  pharmacyId: string,
  timeZone: string,
  at: Date = now(),
): Promise<number> {
  const stale = await db
    .select({ id: pharmacistSessions.id, startedAt: pharmacistSessions.startedAt })
    .from(pharmacistSessions)
    .where(
      and(
        eq(pharmacistSessions.pharmacyId, pharmacyId),
        isNull(pharmacistSessions.endedAt),
        lt(pharmacistSessions.startedAt, todayStart(timeZone, at)),
      ),
    );
  for (const session of stale) {
    const nextDay = addDays(dayInTimezone(session.startedAt, timeZone), 1);
    await db
      .update(pharmacistSessions)
      .set({ endedAt: zonedDayStart(nextDay, timeZone), endedHow: "auto" })
      .where(and(eq(pharmacistSessions.id, session.id), isNull(pharmacistSessions.endedAt)));
  }
  return stale.length;
}

export type DutyState = {
  /** The branch refuses locked drugs while nobody is on duty. */
  lockOn: boolean;
  /** On duty now, the most recently started first. */
  pharmacists: { id: string; name: string }[];
  /** When this was read (ms), so the till keeps the newest. */
  checkedAt: number;
};

/** A branch's lock and who is on duty, for the till and the top bar. */
export async function dutyState(
  db: DbOrTx,
  pharmacy: { id: string; timezone: string },
  branchId: string,
): Promise<DutyState> {
  const at = now();
  const [[row], onDuty] = await Promise.all([
    db
      .select({ lockOn: branches.pharmacistLock })
      .from(branches)
      .where(and(eq(branches.id, branchId), eq(branches.pharmacyId, pharmacy.id))),
    pharmacistsOnDuty(db, { pharmacyId: pharmacy.id, branchId, timeZone: pharmacy.timezone, at }),
  ]);
  return {
    lockOn: row?.lockOn ?? true,
    pharmacists: onDuty.map((p) => ({ id: p.userId, name: p.name })),
    checkedAt: at.getTime(),
  };
}

export type DutyCheck =
  | { ok: true; pharmacistId: string | null }
  | { ok: false; blocked: string[] };

/**
 * The server-side check of a sale: with the branch's lock on and nobody on
 * duty, lines of a locked class are refused (their names are returned). The
 * pharmacist recorded on the sale is the one the cashier chose if they are on
 * duty, else the one who started most recently, else none.
 */
export function checkDuty(input: {
  lockOn: boolean;
  onDuty: Pick<OnDutyPharmacist, "userId">[];
  lines: { name: string; legalClass: LegalClass }[];
  chosen?: string | null;
}): DutyCheck {
  if (input.onDuty.length === 0) {
    const blocked = input.lockOn
      ? input.lines.filter((line) => isLockedClass(line.legalClass)).map((line) => line.name)
      : [];
    return blocked.length > 0 ? { ok: false, blocked } : { ok: true, pharmacistId: null };
  }
  const chosen = input.onDuty.find((p) => p.userId === input.chosen);
  return { ok: true, pharmacistId: (chosen ?? input.onDuty[0]).userId };
}

/** Switches a branch's lock and records who did it. Returns false when it already had that value. */
export async function setPharmacistLock(
  tx: DbOrTx,
  input: { pharmacyId: string; branchId: string; on: boolean; userId: string },
): Promise<boolean> {
  const changed = await tx
    .update(branches)
    .set({ pharmacistLock: input.on })
    .where(
      and(
        eq(branches.id, input.branchId),
        eq(branches.pharmacyId, input.pharmacyId),
        ne(branches.pharmacistLock, input.on),
      ),
    )
    .returning({ id: branches.id });
  if (changed.length === 0) return false;
  await tx.insert(pharmacistLockChanges).values({
    pharmacyId: input.pharmacyId,
    branchId: input.branchId,
    userId: input.userId,
    switchedOn: input.on,
  });
  return true;
}
