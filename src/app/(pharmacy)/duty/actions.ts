"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { users, type User } from "@/db/schema";
import { getT } from "@/i18n/server";
import type { ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-error";
import { todayInTimezone, zonedDayStart } from "@/lib/dates";
import { endDuty, isPharmacist, setPharmacistLock, startDuty } from "@/lib/pharmacist-duty";
import { checkClockPin, clockIn, clockOut, openEntryOf } from "@/lib/time-clock";
import { checkbox, formToObject, requiredId } from "@/lib/validation";

/** Admins manage every branch; a manager manages their own. */
function managesBranch(user: Pick<User, "role" | "branchId">, branchId: string): boolean {
  return user.role === "admin" || (user.role === "manager" && user.branchId === branchId);
}

function revalidateDuty() {
  revalidatePath("/duty");
  revalidatePath("/pos");
}

const pinSchema = z.object({
  person: requiredId,
  pin: z.string(),
  mode: z.enum(["start", "end"]),
  clockOut: checkbox,
});

/**
 * A pharmacist starts or ends duty in the current branch with their PIN.
 * Starting clocks them in when they are not in yet (the time clock starts the
 * session). Ending can clock them out too, or only end duty (stepping out).
 */
export async function dutyWithPin(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = pinSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: { person: t("common.required") } };
  const { person, pin, mode } = parsed.data;
  const db = await getDb();

  const [pharmacist] = await db
    .select({ id: users.id, name: users.name, pharmacistLicense: users.pharmacistLicense })
    .from(users)
    .where(and(eq(users.id, person), eq(users.pharmacyId, pharmacy.id), eq(users.isActive, true)))
    .limit(1);
  if (!pharmacist || !isPharmacist(pharmacist)) {
    return { ok: false, fieldErrors: { person: t("duty.notPharmacist") } };
  }

  // Outside any transaction, so a wrong PIN is still counted.
  const today = todayInTimezone(pharmacy.timezone);
  const check = await checkClockPin(db, {
    pharmacyId: pharmacy.id,
    person: `u:${pharmacist.id}`,
    pin,
    branch,
    day: today,
  });
  if (!check.ok) {
    const field = check.error === "timeClock.notEmployed" ? "person" : "pin";
    return { ok: false, fieldErrors: { [field]: t(check.error) } };
  }

  try {
    const message = await db.transaction(async (tx) => {
      const open = await openEntryOf(tx, pharmacy.id, check.profileId);
      const inToday = open !== null && open.clockIn >= zonedDayStart(today, pharmacy.timezone);
      if (mode === "start") {
        if (inToday) {
          await startDuty(tx, {
            pharmacyId: pharmacy.id,
            branchId: branch.id,
            userId: pharmacist.id,
            timeZone: pharmacy.timezone,
          });
        } else {
          const result = await clockIn(tx, {
            pharmacyId: pharmacy.id,
            branchId: branch.id,
            profileId: check.profileId,
            source: "pin",
            by: user.id,
            timeZone: pharmacy.timezone,
          });
          if (!result.ok) return t(result.error);
        }
        return t("duty.dutyStarted", { name: pharmacist.name });
      }
      if (parsed.data.clockOut && open) {
        await clockOut(tx, { pharmacyId: pharmacy.id, profileId: check.profileId, source: "pin" });
        return t("duty.endedAndOut", { name: pharmacist.name });
      }
      const ended = await endDuty(tx, {
        pharmacyId: pharmacy.id,
        userId: pharmacist.id,
        branchId: branch.id,
        how: "pin",
        by: user.id,
      });
      return ended > 0 ? t("duty.ended", { name: pharmacist.name }) : null;
    });
    if (message === null) return { ok: false, message: t("duty.notOnDuty", { name: pharmacist.name }) };
    revalidateDuty();
    return { ok: true, message };
  } catch (error) {
    // Two taps at once: the other one already started the session.
    if (!isUniqueViolation(error)) throw error;
    revalidateDuty();
    return { ok: true, message: t("duty.dutyStarted", { name: pharmacist.name }) };
  }
}

const idArg = z.tuple([requiredId, requiredId]);

/** A manager or admin ends someone's duty in their branch (they forgot, or left). */
export async function endDutyAsManager(userId: string, branchId: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (!idArg.safeParse([userId, branchId]).success) return { ok: false, message: t("common.notFound") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!managesBranch(user, branch.id)) return { ok: false, message: t("duty.notAllowed") };
  const db = await getDb();
  const ended = await endDuty(db, {
    pharmacyId: pharmacy.id,
    userId,
    branchId: branch.id,
    how: "manager",
    by: user.id,
  });
  if (ended === 0) return { ok: false, message: t("common.notFound") };
  revalidateDuty();
  return { ok: true, message: t("duty.endedByManager") };
}

const lockArg = z.tuple([requiredId, z.boolean()]);

/** Switches the current branch's pharmacist lock (admin, or the branch's manager). */
export async function switchPharmacistLock(branchId: string, on: boolean): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (!lockArg.safeParse([branchId, on]).success) return { ok: false, message: t("common.notFound") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!managesBranch(user, branch.id)) return { ok: false, message: t("duty.notAllowed") };
  const db = await getDb();
  await db.transaction((tx) =>
    setPharmacistLock(tx, { pharmacyId: pharmacy.id, branchId: branch.id, on, userId: user.id }),
  );
  revalidateDuty();
  return { ok: true, message: t(on ? "duty.lockSwitchedOn" : "duty.lockSwitchedOff") };
}
