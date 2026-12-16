"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { staffProfiles, timeEntries, users, type TimeEntry } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { writeAudit } from "@/lib/audit";
import { requirePharmacy } from "@/lib/auth";
import { branchScope, inScope } from "@/lib/branches";
import { isUniqueViolation } from "@/lib/db-error";
import { dayInTimezone, localDateTime, todayInTimezone, zonedDateTime, zonedDayStart } from "@/lib/dates";
import { lockedMonthMessage } from "@/lib/payroll-lock";
import { getPayrollRules } from "@/lib/payroll-rules";
import { approvedOtInWeek, entryChecks } from "@/lib/overtime";
import { weekCapMinutes } from "@/lib/roster-data";
import { now } from "@/lib/time";
import {
  checkClockPin,
  clockIn,
  clockOut,
  employedOn,
  entryMinutes,
  openEntryOf,
  parsePersonKey,
  profileForUser,
} from "@/lib/time-clock";
import { formToObject, requiredId, requiredText } from "@/lib/validation";

const PAGE = "/staff/time";
/** Longest entry a manager can type: a shift crossing midnight fits easily. */
const MAX_ENTRY_HOURS = 24;

type T = Awaited<ReturnType<typeof getT>>;

/** "8 h 05 min" */
function duration(minutes: number, t: T): string {
  return t("timeClock.duration", { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, "0") });
}

async function clockMessage(
  t: T,
  result: { entry: TimeEntry; direction: "in" | "out" },
  name: string,
  timeZone: string,
  pharmacyId: string,
): Promise<string> {
  const time = localDateTime(result.direction === "in" ? result.entry.clockIn : result.entry.clockOut!, timeZone).slice(11);
  if (result.direction === "in") return t("timeClock.clockedIn", { name, time });
  const rules = await getPayrollRules(await getDb(), pharmacyId);
  return t("timeClock.clockedOut", { name, time, paid: duration(entryMinutes(result.entry, rules), t) });
}

/** The signed-in user clocks themselves in or out (on their own phone or the till). */
export async function clockSelf(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const db = await getDb();
  const today = todayInTimezone(pharmacy.timezone);
  const profileId = await profileForUser(db, pharmacy.id, user);
  if (!(await employedOn(db, profileId, today))) return { ok: false, message: t("timeClock.notEmployed") };
  return toggle(db, { pharmacyId: pharmacy.id, branchId: branch.id, timeZone: pharmacy.timezone, profileId, name: user.name, by: user.id, source: "self" }, t);
}

const pinSchema = z.object({ person: z.string().min(1, "common.required"), pin: z.string() });

/** Someone clocks in or out at the shop's device with their PIN. */
export async function clockWithPin(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = pinSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: { person: t("common.required") } };
  const db = await getDb();
  // Outside any transaction, so a wrong PIN is still counted.
  const check = await checkClockPin(db, {
    pharmacyId: pharmacy.id,
    person: parsed.data.person,
    pin: parsed.data.pin,
    branch,
    day: todayInTimezone(pharmacy.timezone),
  });
  if (!check.ok) {
    const field = check.error === "timeClock.notEmployed" ? "person" : "pin";
    return { ok: false, fieldErrors: { [field]: t(check.error) } };
  }
  return toggle(
    db,
    { pharmacyId: pharmacy.id, branchId: branch.id, timeZone: pharmacy.timezone, profileId: check.profileId, name: check.name, by: user.id, source: "pin" },
    t,
  );
}

/** Clocks out when the person is in today, otherwise clocks in. */
async function toggle(
  db: Awaited<ReturnType<typeof getDb>>,
  input: {
    pharmacyId: string;
    branchId: string;
    timeZone: string;
    profileId: string;
    name: string;
    by: string;
    source: "self" | "pin";
  },
  t: T,
): Promise<ActionState> {
  try {
    const result = await db.transaction(async (tx) => {
      const open = await openEntryOf(tx, input.pharmacyId, input.profileId);
      const todayStart = zonedDayStart(todayInTimezone(input.timeZone), input.timeZone);
      if (open && open.clockIn >= todayStart) {
        const out = await clockOut(tx, { pharmacyId: input.pharmacyId, profileId: input.profileId, source: input.source });
        return out.ok ? { entry: out.entry, direction: "out" as const } : out;
      }
      const inResult = await clockIn(tx, { ...input, by: input.by });
      return inResult.ok ? { entry: inResult.entry, direction: "in" as const } : inResult;
    });
    if ("ok" in result) return { ok: false, message: t(result.error) };
    revalidatePath(PAGE);
    return { ok: true, message: await clockMessage(t, result, input.name, input.timeZone, input.pharmacyId) };
  } catch (error) {
    // A second device clocked the same person in at the same moment.
    if (isUniqueViolation(error)) return { ok: false, message: t("timeClock.alreadyIn") };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Managers: add, fix and delete entries. Every change goes into audit_log.
// ---------------------------------------------------------------------------

const minutes = z.preprocess(
  (v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : typeof v === "string" ? Number(v) : v),
  z
    .number({ error: "common.invalidNumber" })
    .int("common.invalidNumber")
    .min(0, "common.mustNotBeNegative")
    .max(MAX_ENTRY_HOURS * 60, "timeClock.breakTooLong")
    .nullable(),
);

const entrySchema = z.object({
  clockIn: z.string().min(1, "common.required"),
  clockOut: z.string().optional(),
  breakMinutes: minutes,
  note: requiredText(300),
});

type EntryTimes = { clockIn: Date; clockOut: Date | null; breakMinutes: number | null; note: string };

/** Reads and checks the times of an entry form; field errors are translated. */
function readTimes(formData: FormData, timeZone: string, t: T): { ok: true; value: EntryTimes } | { ok: false; state: ActionState } {
  const parsed = entrySchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return { ok: false, state: { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) } };
  }
  const inAt = zonedDateTime(parsed.data.clockIn, timeZone);
  if (!inAt) return { ok: false, state: { ok: false, fieldErrors: { clockIn: t("common.invalidDate") } } };
  const outText = parsed.data.clockOut?.trim() ?? "";
  const outAt = outText ? zonedDateTime(outText, timeZone) : null;
  if (outText && !outAt) return { ok: false, state: { ok: false, fieldErrors: { clockOut: t("common.invalidDate") } } };
  const latest = now().getTime() + 5 * 60000;
  if (inAt.getTime() > latest) return { ok: false, state: { ok: false, fieldErrors: { clockIn: t("timeClock.inFuture") } } };
  if (outAt) {
    if (outAt.getTime() > latest) return { ok: false, state: { ok: false, fieldErrors: { clockOut: t("timeClock.inFuture") } } };
    if (outAt <= inAt) return { ok: false, state: { ok: false, fieldErrors: { clockOut: t("timeClock.outBeforeIn") } } };
    if (outAt.getTime() - inAt.getTime() > MAX_ENTRY_HOURS * 3600000) {
      return { ok: false, state: { ok: false, fieldErrors: { clockOut: t("timeClock.tooLong", { hours: MAX_ENTRY_HOURS }) } } };
    }
  }
  return {
    ok: true,
    value: { clockIn: inAt, clockOut: outAt, breakMinutes: parsed.data.breakMinutes, note: parsed.data.note },
  };
}

const snapshot = (
  e: Pick<TimeEntry, "clockIn" | "clockOut" | "breakMinutes" | "note" | "outSource"> &
    Partial<Pick<TimeEntry, "otApprovedMinutes">>,
) => ({
  clockIn: e.clockIn.toISOString(),
  clockOut: e.clockOut?.toISOString() ?? null,
  breakMinutes: e.breakMinutes,
  outSource: e.outSource,
  note: e.note,
  otApprovedMinutes: e.otApprovedMinutes ?? null,
});

/** A manager adds hours someone worked but did not clock (in this branch). */
export async function addTimeEntry(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("timeClock.managersOnly") };
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const person = parsePersonKey(formData.get("person"));
  if (!person) return { ok: false, fieldErrors: { person: t("common.required") } };
  const times = readTimes(formData, pharmacy.timezone, t);
  if (!times.ok) return times.state;

  const db = await getDb();
  let profileId: string;
  if (person.kind === "user") {
    const [found] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.id, person.id), eq(users.pharmacyId, pharmacy.id)));
    if (!found) return { ok: false, fieldErrors: { person: t("common.notFound") } };
    profileId = await profileForUser(db, pharmacy.id, found);
  } else {
    const [found] = await db
      .select({ id: staffProfiles.id })
      .from(staffProfiles)
      .where(and(eq(staffProfiles.id, person.id), eq(staffProfiles.pharmacyId, pharmacy.id)));
    if (!found) return { ok: false, fieldErrors: { person: t("common.notFound") } };
    profileId = found.id;
  }
  const locked = await lockedMonthMessage(db, pharmacy, dayInTimezone(times.value.clockIn, pharmacy.timezone));
  if (locked) return { ok: false, fieldErrors: { clockIn: locked } };

  try {
    await db.transaction(async (tx) => {
      const [entry] = await tx
        .insert(timeEntries)
        .values({
          pharmacyId: pharmacy.id,
          branchId: branch.id,
          profileId,
          clockIn: times.value.clockIn,
          clockOut: times.value.clockOut,
          inSource: "manager",
          outSource: times.value.clockOut ? "manager" : null,
          breakMinutes: times.value.breakMinutes,
          note: times.value.note,
          createdBy: user.id,
        })
        .returning();
      await writeAudit(tx, {
        pharmacyId: pharmacy.id,
        branchId: branch.id,
        entity: "time_entry",
        entityId: entry.id,
        action: "create",
        after: snapshot(entry),
        userId: user.id,
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, fieldErrors: { clockOut: t("timeClock.alreadyOpen") } };
    throw error;
  }
  revalidatePath(PAGE);
  return { ok: true, message: t("timeClock.entryAdded") };
}

/** A manager fixes an entry of their branch (a missed clock-out, a wrong time). */
export async function updateTimeEntry(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("timeClock.managersOnly") };
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const id = requiredId.safeParse(formData.get("id"));
  if (!id.success) return { ok: false, message: t("common.notFound") };
  const times = readTimes(formData, pharmacy.timezone, t);
  if (!times.ok) return times.state;

  const db = await getDb();
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const [entry] = await tx
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.id, id.data), inScope(timeEntries, branchScope(branch))))
      .for("update");
    if (!entry) return { ok: false, message: t("common.notFound") };
    // Neither the entry's month nor the month it would move to may be locked.
    const days = [entry.clockIn, times.value.clockIn].map((at) => dayInTimezone(at, pharmacy.timezone)).sort();
    const locked = await lockedMonthMessage(tx, pharmacy, days[0], days[1]);
    if (locked) return { ok: false, message: locked };
    const outChanged = (entry.clockOut?.getTime() ?? null) !== (times.value.clockOut?.getTime() ?? null);
    // New times make an earlier overtime review stale: it must be reviewed again.
    const timesChanged =
      outChanged ||
      entry.clockIn.getTime() !== times.value.clockIn.getTime() ||
      entry.breakMinutes !== times.value.breakMinutes;
    const [after] = await tx
      .update(timeEntries)
      .set({
        clockIn: times.value.clockIn,
        clockOut: times.value.clockOut,
        breakMinutes: times.value.breakMinutes,
        note: times.value.note,
        ...(timesChanged ? { otApprovedMinutes: null, otApprovedBy: null, otApprovedAt: null } : {}),
        // A clock-out the manager set (or confirmed) is no longer "closed by the app".
        outSource: times.value.clockOut
          ? outChanged || entry.outSource === "auto"
            ? "manager"
            : entry.outSource
          : null,
      })
      .where(eq(timeEntries.id, entry.id))
      .returning();
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      entity: "time_entry",
      entityId: entry.id,
      action: "update",
      before: snapshot(entry),
      after: snapshot(after),
      userId: user.id,
    });
    return { ok: true, message: t("timeClock.entrySaved") };
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) return { ok: false, fieldErrors: { clockOut: t("timeClock.alreadyOpen") } };
    throw error;
  });
  if (outcome?.ok) revalidatePath(PAGE);
  return outcome;
}

/** A manager removes an entry made by mistake (kept in the audit log). */
export async function deleteTimeEntry(entryId: string, branchId: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("timeClock.managersOnly") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  const id = requiredId.safeParse(entryId);
  if (!id.success) return { ok: false, message: t("common.notFound") };

  const db = await getDb();
  const done = await db.transaction(async (tx): Promise<true | string | false> => {
    const [found] = await tx
      .select({ clockIn: timeEntries.clockIn })
      .from(timeEntries)
      .where(and(eq(timeEntries.id, id.data), inScope(timeEntries, branchScope(branch))))
      .for("update");
    if (!found) return false;
    const locked = await lockedMonthMessage(tx, pharmacy, dayInTimezone(found.clockIn, pharmacy.timezone));
    if (locked) return locked;
    const [entry] = await tx
      .delete(timeEntries)
      .where(and(eq(timeEntries.id, id.data), inScope(timeEntries, branchScope(branch))))
      .returning();
    if (!entry) return false;
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      entity: "time_entry",
      entityId: entry.id,
      action: "delete",
      before: snapshot(entry),
      userId: user.id,
    });
    return true;
  });
  if (!done) return { ok: false, message: t("common.notFound") };
  if (done !== true) return { ok: false, message: done };
  revalidatePath(PAGE);
  return { ok: true, message: t("timeClock.entryDeleted") };
}

const approveSchema = z.object({
  id: requiredId,
  minutes: z.coerce.number().int("common.invalidNumber").min(0, "common.mustNotBeNegative"),
});

/**
 * A manager reviews an entry's extra time (worked outside the roster): the
 * minutes approved are paid as overtime, the rest is not paid. 0 = reviewed,
 * nothing paid. The weekly cap on overtime plus holiday work still applies.
 */
export async function approveOvertime(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("timeClock.managersOnly") };
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = approveSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const { id, minutes } = parsed.data;

  const db = await getDb();
  const rules = await getPayrollRules(db, pharmacy.id);
  const today = todayInTimezone(pharmacy.timezone);
  const outcome = await db.transaction(async (tx): Promise<ActionState> => {
    const [entry] = await tx
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.id, id), inScope(timeEntries, branchScope(branch))))
      .for("update");
    if (!entry) return { ok: false, message: t("common.notFound") };
    const locked = await lockedMonthMessage(tx, pharmacy, dayInTimezone(entry.clockIn, pharmacy.timezone));
    if (locked) return { ok: false, message: locked };
    const check = (
      await entryChecks(tx, pharmacy.id, [entry], pharmacy.timezone, rules, zonedDayStart(today, pharmacy.timezone))
    ).get(entry.id);
    // Still open, or its clock-out must be fixed first.
    if (!check) return { ok: false, message: t("roster.otFixFirst") };
    if (minutes > check.extraMinutes) {
      return { ok: false, fieldErrors: { minutes: t("roster.otTooMany", { max: check.extraMinutes }) } };
    }
    if (minutes > 0) {
      const [profile] = await tx
        .select({ weeklyDayOff: staffProfiles.weeklyDayOff })
        .from(staffProfiles)
        .where(and(eq(staffProfiles.id, entry.profileId), eq(staffProfiles.pharmacyId, pharmacy.id)));
      const day = localDateTime(entry.clockIn, pharmacy.timezone).slice(0, 10);
      const rostered = await weekCapMinutes(tx, {
        pharmacyId: pharmacy.id,
        profileId: entry.profileId,
        day,
        weeklyDayOff: profile?.weeklyDayOff ?? null,
        rules,
        change: null,
      });
      const approved = await approvedOtInWeek(tx, {
        pharmacyId: pharmacy.id,
        profileId: entry.profileId,
        day,
        timeZone: pharmacy.timezone,
        exceptEntryId: entry.id,
      });
      const cap = Math.round(rules.otCapWeek * 60);
      if (rostered + approved + minutes > cap) {
        return {
          ok: false,
          fieldErrors: {
            minutes: t("roster.otCapApprove", { cap: rules.otCapWeek, left: Math.max(0, cap - rostered - approved) }),
          },
        };
      }
    }
    const [after] = await tx
      .update(timeEntries)
      .set({ otApprovedMinutes: minutes, otApprovedBy: user.id, otApprovedAt: now() })
      .where(eq(timeEntries.id, entry.id))
      .returning();
    await writeAudit(tx, {
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      entity: "time_entry",
      entityId: entry.id,
      action: "update",
      before: snapshot(entry),
      after: snapshot(after),
      userId: user.id,
    });
    return {
      ok: true,
      message: minutes > 0 ? t("roster.otApproved", { minutes }) : t("roster.otNotPaid"),
    };
  });
  if (outcome?.ok) revalidatePath(PAGE);
  return outcome;
}
