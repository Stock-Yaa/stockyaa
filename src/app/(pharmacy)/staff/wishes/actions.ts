"use server";

import { and, eq, gte, lte, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import {
  branches,
  leaveRequests,
  REQUEST_LEAVE_KINDS,
  rosterEntries,
  scheduleWishes,
  SHIFT_PREFS,
  shiftRequests,
  staffProfiles,
  type RequestLeaveKind,
} from "@/db/schema";
import { getT } from "@/i18n/server";
import type { ActionState } from "@/lib/action";
import { requirePharmacy } from "@/lib/auth";
import { monthDays } from "@/lib/commission";
import { isCalendarDay, todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { getLeavePolicies, leaveDayCount, leaveDays, serviceMonthsOn } from "@/lib/leave";
import { getPayrollRules } from "@/lib/payroll-rules";
import { clockSpan, openingOn } from "@/lib/roster";
import { branchSetup } from "@/lib/roster-data";
import { Refused } from "@/lib/roster-write";
import { choiceSpan, clockTexts, DAY_CHOICES, shiftTimes } from "@/lib/schedule";
import { getSchedule, scheduleRules } from "@/lib/schedule-data";
import { notifyManagers } from "@/lib/schedule-notify";
import { now } from "@/lib/time";
import { employedOn, profileForUser } from "@/lib/time-clock";
import { homeBranch, leaveRuns, wishMonth } from "./own";

/*
 * What staff ask for: their wishes for a month (with leave), and a change to
 * a shift. Nothing here touches the roster, the schedule or a leave record:
 * a manager's answer in staff/schedule does.
 */

const refresh = () => revalidatePath("/", "layout");

const wishesSchema = z.object({
  month: z.string(),
  pref: z.enum(SHIFT_PREFS),
  otDays: z.array(z.number().int().min(0).max(6)).max(7),
  daysOff: z.array(z.string().refine(isCalendarDay)).max(31),
  leave: z.record(z.string().refine(isCalendarDay), z.enum(REQUEST_LEAVE_KINDS)),
  note: z.string().trim().max(300),
});
export type WishesInput = z.infer<typeof wishesSchema>;

/** Sends (or sends again) the person's own wishes for a month. */
export async function sendWishes(input: WishesInput): Promise<ActionState> {
  const { user, pharmacy, branch, branches: mine } = await requirePharmacy();
  const t = await getT();
  if (user.role === "admin") return { ok: false, message: t("common.notFound") };
  const today = todayInTimezone(pharmacy.timezone);
  const parsed = wishesSchema.safeParse(input);
  if (!parsed.success || !wishMonth(parsed.data.month, today)) return { ok: false, message: t("common.somethingWrong") };
  const { month, pref, note } = parsed.data;
  const home = homeBranch(user, branch, mine);
  const inMonth = (day: string) => day.slice(0, 7) === month && day >= today;
  const daysOff = [...new Set(parsed.data.daysOff)].sort();
  const leave = new Map(Object.entries(parsed.data.leave) as [string, RequestLeaveKind][]);
  if (!daysOff.every(inMonth) || ![...leave.keys()].every(inMonth) || daysOff.some((d) => leave.has(d))) {
    return { ok: false, message: t("schedule.daysNotInMonth") };
  }
  if (daysOff.length > home.scheduleDaysOff) {
    return { ok: false, message: t("schedule.tooManyDaysOff", { count: home.scheduleDaysOff }) };
  }

  const db = await getDb();
  const profileId = await profileForUser(db, pharmacy.id, user);
  const policies = await getLeavePolicies(db, pharmacy.id);
  for (const [day, kind] of leave) {
    const service = await serviceMonthsOn(db, profileId, day);
    if (service === null) return { ok: false, message: t("leave.notEmployed", { name: user.name }) };
    if (service < policies[kind].minServiceMonths) {
      return { ok: false, message: t("schedule.leaveTooEarly", { months: policies[kind].minServiceMonths }) };
    }
  }

  try {
    await db.transaction(async (tx) => {
      // A manager may be answering the person's leave at this moment.
      await tx.select({ id: staffProfiles.id }).from(staffProfiles).where(eq(staffProfiles.id, profileId)).for("update");
      const schedule = await getSchedule(tx, pharmacy.id, home.id, month);
      if (schedule?.status === "approved") throw new Refused(t("schedule.wishesClosed"));

      const { from: first, to: last } = monthDays(month);
      const ofMonth = and(
        eq(leaveRequests.pharmacyId, pharmacy.id),
        eq(leaveRequests.profileId, profileId),
        gte(leaveRequests.startDate, first),
        lte(leaveRequests.startDate, last),
      );
      await tx.delete(leaveRequests).where(and(ofMonth, eq(leaveRequests.status, "waiting")));
      // Leave already approved stays as it is.
      const approved = (await leaveDays(tx, pharmacy.id, first, last)).get(profileId);
      if (approved) for (const day of approved.keys()) leave.delete(day);
      const asked = leaveRuns(leave);
      if (asked.length > 0) {
        // Asked again: the old "no" for those days is history.
        await tx
          .delete(leaveRequests)
          .where(
            and(
              ofMonth,
              eq(leaveRequests.status, "rejected"),
              or(...asked.map((r) => and(lte(leaveRequests.startDate, r.endDate), gte(leaveRequests.endDate, r.startDate)))),
            ),
          );
        await tx.insert(leaveRequests).values(asked.map((r) => ({ ...r, pharmacyId: pharmacy.id, profileId })));
      }
      const wish = {
        pref,
        otDays: [...new Set(parsed.data.otDays)].sort(),
        daysOff: daysOff.filter((d) => !approved?.has(d)),
        note: note || null,
        sentAt: now(),
      };
      await tx
        .insert(scheduleWishes)
        .values({ ...wish, pharmacyId: pharmacy.id, profileId, month })
        .onConflictDoUpdate({ target: [scheduleWishes.profileId, scheduleWishes.month], set: wish });
      await notifyManagers(tx, {
        pharmacyId: pharmacy.id,
        branchId: home.id,
        key: `wishes:${profileId}:${month}`,
        data: {
          kind: "wishes",
          name: user.name,
          month,
          leaveDays: asked.reduce((n, r) => n + leaveDayCount(r.startDate, r.endDate), 0),
        },
      });
    });
  } catch (error) {
    if (error instanceof Refused) return { ok: false, message: error.message };
    throw error;
  }
  refresh();
  return { ok: true, message: t("schedule.wishesSent") };
}

const changeSchema = z.object({
  day: z.string().refine(isCalendarDay),
  branchId: z.uuid(),
  choice: z.enum(DAY_CHOICES),
  startsAt: z.string().max(5),
  endsAt: z.string().max(5),
  reason: z.string().trim().max(200),
});

/** Asks for another shift on a day, to add one, or to have the day off. */
export async function requestChange(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch, branches: mine } = await requirePharmacy();
  const t = await getT();
  const text = (name: string) => String(formData.get(name) ?? "");
  const parsed = changeSchema.safeParse({
    day: text("day"),
    branchId: text("branchId"),
    choice: text("choice"),
    startsAt: text("startsAt"),
    endsAt: text("endsAt"),
    reason: text("reason"),
  });
  const today = todayInTimezone(pharmacy.timezone);
  if (user.role === "admin" || !parsed.success) return { ok: false, message: t("common.somethingWrong") };
  const { day, choice, startsAt, endsAt, reason } = parsed.data;
  const month = day.slice(0, 7);
  if (day < today || !wishMonth(month, today)) return { ok: false, message: t("schedule.dayPassed") };
  const db = await getDb();
  const [at] = await db
    .select()
    .from(branches)
    .where(and(eq(branches.id, parsed.data.branchId), eq(branches.pharmacyId, pharmacy.id), eq(branches.isActive, true)));
  const [profile] = await db
    .select({ id: staffProfiles.id })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.pharmacyId, pharmacy.id), eq(staffProfiles.userId, user.id)));
  if (!at || !profile || !mine.some((b) => b.id === at.id)) return { ok: false, message: t("common.notFound") };
  const schedule = await getSchedule(db, pharmacy.id, homeBranch(user, branch, mine).id, month);
  if (month > today.slice(0, 7) && schedule?.status !== "approved") return { ok: false, message: t("schedule.notApprovedYet") };
  if (!(await employedOn(db, profile.id, day))) return { ok: false, message: t("roster.notEmployed", { name: user.name }) };
  if ((await leaveDays(db, pharmacy.id, day, day)).get(profile.id)) {
    return { ok: false, message: t("schedule.onLeaveThen", { name: user.name }) };
  }

  const setup = await branchSetup(db, pharmacy.id, at.id, day, day);
  const rules = scheduleRules(at, await getPayrollRules(db, pharmacy.id), setup.rules);
  const open = openingOn(day, setup.weekly, setup.dates);
  const span = choiceSpan(choice, open && shiftTimes(open, rules), startsAt, endsAt);
  if (span === "invalid") return { ok: false, fieldErrors: { choice: t("roster.invalidTime") } };
  const present = await db
    .select({ startsAt: rosterEntries.startsAt, endsAt: rosterEntries.endsAt })
    .from(rosterEntries)
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacy.id),
        eq(rosterEntries.branchId, at.id),
        eq(rosterEntries.profileId, profile.id),
        eq(rosterEntries.day, day),
      ),
    );
  const current = present.length === 1 ? clockSpan(present[0].startsAt, present[0].endsAt) : null;
  const same = span ? current?.start === span.start && current.end === span.end : present.length === 0;
  if (same) return { ok: false, fieldErrors: { choice: t("schedule.sameAsNow") } };

  const times = span ? clockTexts(span) : { startsAt: null, endsAt: null };
  const asked = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(shiftRequests)
      .values({ ...times, pharmacyId: pharmacy.id, branchId: at.id, profileId: profile.id, day, reason: reason || null })
      // The same day is already waiting for an answer.
      .onConflictDoNothing()
      .returning({ id: shiftRequests.id });
    if (!row) return false;
    await notifyManagers(tx, {
      pharmacyId: pharmacy.id,
      branchId: at.id,
      key: `change:${row.id}`,
      data: { kind: "change", name: user.name, month, day, time: span ? `${times.startsAt}–${times.endsAt}` : null },
    });
    return true;
  });
  if (!asked) return { ok: false, message: t("schedule.alreadyAsked", { day: (await getFormat(pharmacy)).day(day) }) };
  refresh();
  return { ok: true, message: t("schedule.changeSent") };
}
