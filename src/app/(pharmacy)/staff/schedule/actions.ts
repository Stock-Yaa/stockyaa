"use server";

import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, type DbOrTx, type Tx } from "@/db";
import {
  leaveRequests,
  rosterEntries,
  schedules,
  scheduleShifts,
  shiftRequests,
  staffProfiles,
  type Branch,
  type Pharmacy,
  type RequestStatus,
  type User,
} from "@/db/schema";
import { getT } from "@/i18n/server";
import type { ActionState } from "@/lib/action";
import { branchChanged, isManager } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { isMonth } from "@/lib/commission";
import { isCalendarDay, todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { addLeave, leaveDayCount, leaveDays, serviceMonthsOn } from "@/lib/leave";
import { lockedMonthMessage } from "@/lib/payroll-lock";
import { hoursText } from "@/lib/roster";
import { isHolidayFor } from "@/lib/roster-data";
import { Refused, replaceDay, rosterShift } from "@/lib/roster-write";
import {
  buildSchedule,
  choiceSpan,
  clockTexts,
  DAY_CHOICES,
  holidayFor,
  personProblems,
  shiftTimes,
  type DayChoice,
} from "@/lib/schedule";
import { loadSchedule, type ScheduleMember, type ScheduleView } from "@/lib/schedule-data";
import { managersDone, notifyPerson } from "@/lib/schedule-notify";
import { now } from "@/lib/time";
import { profileForUser } from "@/lib/time-clock";
import { requiredId } from "@/lib/validation";

/*
 * The month's schedule: a manager or admin answers what staff ask for, makes
 * the draft, changes it and approves it into the roster. Staff send their
 * side from staff/wishes.
 */

// The bell counts, the roster, leave and both schedule pages all change.
const refresh = () => revalidatePath("/", "layout");

type T = Awaited<ReturnType<typeof getT>>;
type Context = { user: User; pharmacy: Pharmacy; branch: Branch; t: T };

/** The signed-in manager or admin, still in the branch the page was made for. */
async function managerContext(branchId: string | FormData): Promise<Context | { error: ActionState }> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (!isManager(user)) return { error: { ok: false, message: t("schedule.managersOnly") } };
  const changed = typeof branchId === "string" ? branchId !== branch.id : branchChanged(branchId, branch);
  if (changed) return { error: { ok: false, message: t("branches.changedElsewhere") } };
  return { user: user as User, pharmacy, branch, t };
}

/** A month that can still be planned: this one or a later one. */
const plannable = (month: unknown, today: string): month is string =>
  typeof month === "string" && isMonth(month) && month >= today.slice(0, 7);

/** Runs a change that may be refused halfway, undoing all of it. */
async function orRefused(run: () => Promise<ActionState>): Promise<ActionState> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Refused) return { ok: false, message: error.message };
    throw error;
  }
}

/** The branch's schedule of the month, made when needed. Locked until the transaction ends. */
async function lockSchedule(tx: Tx, pharmacyId: string, branchId: string, month: string) {
  await tx.insert(schedules).values({ pharmacyId, branchId, month, people: {}, builtFor: [] }).onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(schedules)
    .where(and(eq(schedules.pharmacyId, pharmacyId), eq(schedules.branchId, branchId), eq(schedules.month, month)))
    .for("update");
  return row;
}

const waitingLeave = (members: readonly ScheduleMember[]) =>
  members.some((m) => m.included && m.requests.some((r) => r.status === "waiting"));

/** Puts someone in the month's schedule or leaves them out. */
export async function setInSchedule(month: string, person: string, included: boolean, branchId: string): Promise<ActionState> {
  const ctx = await managerContext(branchId);
  if ("error" in ctx) return ctx.error;
  const { pharmacy, branch, t } = ctx;
  const today = todayInTimezone(pharmacy.timezone);
  if (!plannable(month, today) || typeof included !== "boolean") return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const view = await loadSchedule(db, { pharmacyId: pharmacy.id, branch, month, today });
  if (view.approved) return { ok: false, message: t("schedule.alreadyApproved") };
  if (!view.members.some((m) => m.staff.key === person)) return { ok: false, message: t("common.notFound") };
  // Everyone as shown now, so that the choice stays when defaults change.
  const people = Object.fromEntries(view.members.map((m) => [m.staff.key, m.staff.key === person ? included : m.included]));
  await db.transaction(async (tx) => {
    const row = await lockSchedule(tx, pharmacy.id, branch.id, month);
    await tx.update(schedules).set({ people }).where(eq(schedules.id, row.id));
  });
  refresh();
  return { ok: true };
}

/** Approves or rejects leave a person of the branch asked for. */
export async function decideLeave(id: string, answer: RequestStatus, branchId: string): Promise<ActionState> {
  const ctx = await managerContext(branchId);
  if ("error" in ctx) return ctx.error;
  const { user, pharmacy, branch, t } = ctx;
  if (!requiredId.safeParse(id).success || (answer !== "approved" && answer !== "rejected")) {
    return { ok: false, message: t("common.notFound") };
  }
  const db = await getDb();
  const [asked] = await db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.id, id), eq(leaveRequests.pharmacyId, pharmacy.id)));
  const member = asked && (await memberOf(db, ctx, asked.profileId, asked.startDate.slice(0, 7)));
  if (!asked || !member) return { ok: false, message: t("schedule.requestGone") };
  if (member.staff.user?.id === user.id && user.role !== "admin") return { ok: false, message: t("schedule.notYourOwn") };
  const { startDate, endDate, kind, profileId } = asked;
  if (answer === "approved") {
    const locked = await lockedMonthMessage(db, pharmacy, startDate, endDate);
    if (locked) return { ok: false, message: locked };
  }
  return orRefused(async () => {
    await db.transaction(async (tx) => {
      // The person may be sending their wishes again at this moment.
      await lockProfile(tx, pharmacy.id, profileId);
      const [taken] = await tx
        .update(leaveRequests)
        .set({ status: answer, decidedBy: user.id, decidedAt: now() })
        .where(and(eq(leaveRequests.id, id), eq(leaveRequests.pharmacyId, pharmacy.id), eq(leaveRequests.status, "waiting")))
        .returning({ id: leaveRequests.id });
      if (!taken) throw new Refused(t("schedule.requestGone"));
      if (answer === "approved") {
        const [first, last] = [await serviceMonthsOn(tx, profileId, startDate), await serviceMonthsOn(tx, profileId, endDate)];
        if (first === null || last === null) throw new Refused(t("leave.notEmployed", { name: member.staff.name }));
        const added = await addLeave(tx, {
          pharmacyId: pharmacy.id,
          profileId,
          kind,
          startDate,
          endDate,
          days: leaveDayCount(startDate, endDate),
          note: null,
          createdBy: user.id,
          serviceMonths: first,
        });
        if (!added) throw new Refused(t("leave.overlaps", { name: member.staff.name }));
        await tx.update(leaveRequests).set({ leaveRecordId: added.id }).where(eq(leaveRequests.id, id));
      }
      await notifyPerson(tx, {
        pharmacyId: pharmacy.id,
        branchId: branch.id,
        userId: member.staff.user?.id ?? null,
        key: `leave:${id}`,
        data: { kind: "leave", answer, month: startDate.slice(0, 7), leave: kind, from: startDate, to: endDate },
      });
    });
    refresh();
    return { ok: true, message: t(answer === "approved" ? "schedule.leaveApproved" : "schedule.leaveRejected") };
  });
}

/** One change at a time to what a person asks for. */
async function lockProfile(tx: Tx, pharmacyId: string, profileId: string): Promise<void> {
  await tx
    .select({ id: staffProfiles.id })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.id, profileId), eq(staffProfiles.pharmacyId, pharmacyId)))
    .for("update");
}

/** The person as someone who can be in this branch's schedule, or undefined. */
async function memberOf(db: DbOrTx, { pharmacy, branch }: Context, profileId: string, month: string): Promise<ScheduleMember | undefined> {
  const view = await loadSchedule(db, { pharmacyId: pharmacy.id, branch, month, today: `${month}-01` });
  return view.members.find((m) => m.id === profileId);
}

/** Reminds someone who has not sent their wishes for the month. */
export async function remindPerson(month: string, person: string, branchId: string): Promise<ActionState> {
  const ctx = await managerContext(branchId);
  if ("error" in ctx) return ctx.error;
  const { pharmacy, branch, t } = ctx;
  const today = todayInTimezone(pharmacy.timezone);
  if (!plannable(month, today)) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const view = await loadSchedule(db, { pharmacyId: pharmacy.id, branch, month, today });
  const member = view.members.find((m) => m.staff.key === person);
  if (!member?.staff.user || member.wish || view.approved) return { ok: false, message: t("common.notFound") };
  await notifyPerson(db, {
    pharmacyId: pharmacy.id,
    branchId: branch.id,
    userId: member.staff.user.id,
    key: `reminder:${month}`,
    data: { kind: "reminder", month },
  });
  refresh();
  return { ok: true, message: t("schedule.reminded", { name: member.staff.name }) };
}

/** Makes the draft from the wishes, in place of any draft there was. */
export async function createDraft(month: string, branchId: string): Promise<ActionState> {
  const ctx = await managerContext(branchId);
  if ("error" in ctx) return ctx.error;
  const { pharmacy, branch, t } = ctx;
  const today = todayInTimezone(pharmacy.timezone);
  if (!plannable(month, today)) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  // Wishes sent while the draft is being made count as newer than it.
  const startedAt = now();
  const load = () => loadSchedule(db, { pharmacyId: pharmacy.id, branch, month, today, fresh: true });
  let view = await load();
  const refused = draftRefusal(view, t);
  if (refused) return { ok: false, message: refused };
  // A person who has never been on the staff page gets their profile now.
  const without = view.members.filter((m) => m.included && !m.staff.profileIdOrNull && m.staff.user);
  if (without.length > 0) {
    for (const m of without) await profileForUser(db, pharmacy.id, { id: m.staff.user!.id, name: m.staff.name });
    view = await load();
  }

  const plan = buildSchedule(view.days, view.people, view.rules);
  const rows = [...plan].flatMap(([profileId, days]) => [...days].map(([day, span]) => ({ profileId, day, ...clockTexts(span) })));
  return orRefused(async () => {
    await db.transaction(async (tx) => {
      const row = await lockSchedule(tx, pharmacy.id, branch.id, month);
      if (row.status === "approved") throw new Refused(t("schedule.alreadyApproved"));
      await tx.delete(scheduleShifts).where(eq(scheduleShifts.scheduleId, row.id));
      if (rows.length > 0) await tx.insert(scheduleShifts).values(rows.map((r) => ({ ...r, scheduleId: row.id })));
      await tx
        .update(schedules)
        .set({ fromDay: view.from, builtFor: view.people.map((p) => p.id), builtAt: startedAt })
        .where(eq(schedules.id, row.id));
    });
    refresh();
    return { ok: true, message: t("schedule.draftReady") };
  });
}

function draftRefusal(view: ScheduleView, t: T): string | null {
  if (view.approved) return t("schedule.alreadyApproved");
  if (waitingLeave(view.members)) return t("schedule.answerLeaveFirst");
  if (!view.hasOpeningHours) return t("roster.noOpeningHours");
  if (view.people.length === 0) return t("schedule.nobody");
  return null;
}

/** Changes what people do on one day, in the draft or, once approved, in the roster. */
export async function saveScheduleDay(formData: FormData): Promise<ActionState> {
  const ctx = await managerContext(formData);
  if ("error" in ctx) return ctx.error;
  const { user, pharmacy, branch, t } = ctx;
  const month = formData.get("month");
  const day = String(formData.get("day") ?? "");
  const today = todayInTimezone(pharmacy.timezone);
  if (!plannable(month, today) || !isCalendarDay(day)) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const view = await loadSchedule(db, { pharmacyId: pharmacy.id, branch, month, today });
  const info = view.days.find((d) => d.day === day);
  if (!info || !(view.approved || view.hasDraft)) return { ok: false, message: t("common.notFound") };
  // The page may show a draft that was approved in the meantime.
  if (formData.get("approved") !== String(view.approved)) return { ok: false, message: t("schedule.changedMeanwhile") };

  const times = info.open ? shiftTimes(info.open, view.rules) : null;
  const changes: { person: ScheduleView["people"][number]; name: string; span: { start: number; end: number } | null }[] = [];
  const fieldErrors: Record<string, string> = {};
  for (const person of view.people) {
    const choice = formData.get(`choice_${person.id}`);
    // "keep": on leave, or several shifts that this form does not change.
    if (typeof choice !== "string" || choice === "keep") continue;
    if (!DAY_CHOICES.includes(choice as DayChoice)) return { ok: false, message: t("common.invalidChoice") };
    const span = choiceSpan(
      choice as DayChoice,
      times,
      String(formData.get(`start_${person.id}`) ?? ""),
      String(formData.get(`end_${person.id}`) ?? ""),
    );
    if (span === "invalid") {
      fieldErrors[person.id] = t("roster.invalidTime");
      continue;
    }
    const present = view.plan.get(person.id)?.get(day) ?? [];
    const same = span ? present.length === 1 && present[0].start === span.start && present[0].end === span.end : present.length === 0;
    if (same) continue;
    const name = view.members.find((m) => m.id === person.id)?.staff.name ?? "";
    if (span && person.leave.has(day)) fieldErrors[person.id] = t("schedule.onLeaveThen", { name });
    changes.push({ person, name, span });
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  if (changes.length === 0) return { ok: true };

  return orRefused(async () => {
    await db.transaction(async (tx) => {
      const row = await lockSchedule(tx, pharmacy.id, branch.id, month);
      if ((row.status === "approved") !== view.approved) throw new Refused(t("schedule.changedMeanwhile"));
      // Days off first, so that one person's new shift never meets another's old one.
      for (const { person, name, span } of [...changes].sort((a, b) => Number(a.span !== null) - Number(b.span !== null))) {
        if (view.approved) {
          await replaceDay(tx, t, {
            pharmacyId: pharmacy.id,
            branchId: branch.id,
            userId: user.id,
            person: { profileId: person.id, name, weeklyDayOff: person.weeklyDayOff },
            day,
            shift: span && rosterShift(day, span, holidayFor(info, person), view.rules),
          });
          continue;
        }
        await tx
          .delete(scheduleShifts)
          .where(and(eq(scheduleShifts.scheduleId, row.id), eq(scheduleShifts.profileId, person.id), eq(scheduleShifts.day, day)));
        if (span) await tx.insert(scheduleShifts).values({ scheduleId: row.id, profileId: person.id, day, ...clockTexts(span) });
      }
    });
    refresh();
    return { ok: true, message: t("schedule.dayChanged") };
  });
}

/** Puts the draft into the roster, in place of what its people had there, and tells them. */
export async function approveSchedule(month: string, branchId: string): Promise<ActionState> {
  const ctx = await managerContext(branchId);
  if ("error" in ctx) return ctx.error;
  const { user, pharmacy, branch, t } = ctx;
  const today = todayInTimezone(pharmacy.timezone);
  if (!plannable(month, today)) return { ok: false, message: t("common.notFound") };
  const [db, f] = await Promise.all([getDb(), getFormat(pharmacy)]);
  return orRefused(async () => {
    await db.transaction(async (tx) => {
      const row = await lockSchedule(tx, pharmacy.id, branch.id, month);
      if (row.status === "approved") throw new Refused(t("schedule.alreadyApproved"));
      const view = await loadSchedule(tx, { pharmacyId: pharmacy.id, branch, month, today });
      if (!view.hasDraft) throw new Refused(t("common.notFound"));
      if (waitingLeave(view.members)) throw new Refused(t("schedule.answerLeaveFirst"));
      const nameOf = new Map(view.members.map((m) => [m.id, m.staff.name]));
      // What the roster itself refuses cannot be approved either.
      for (const p of personProblems(view.days, view.people, view.rules, view.plan)) {
        const name = nameOf.get(p.id) ?? "";
        const days = "days" in p && Array.isArray(p.days) ? p.days : [];
        const at = days.length > 0 ? f.day(days[0]) : "";
        if (p.problem === "leave") throw new Refused(t("schedule.approveLeave", { name, day: at }));
        if (p.problem === "away") throw new Refused(t("schedule.approveAway", { name, day: at }));
        if (p.problem === "notEmployed") throw new Refused(t("schedule.approveNotEmployed", { name, day: at }));
        if (p.problem === "cap") {
          throw new Refused(
            t("roster.otCapBlocked", { name, hours: hoursText(p.minutes), cap: hoursText(view.rules.capWeekMinutes) }),
          );
        }
      }

      const ids = view.people.map((p) => p.id);
      if (ids.length > 0) {
        await tx
          .delete(rosterEntries)
          .where(
            and(
              eq(rosterEntries.pharmacyId, pharmacy.id),
              eq(rosterEntries.branchId, branch.id),
              inArray(rosterEntries.profileId, ids),
              gte(rosterEntries.day, view.from),
              lte(rosterEntries.day, view.to),
            ),
          );
      }
      const infoOf = new Map(view.days.map((d) => [d.day, d]));
      const rows = view.people.flatMap((person) =>
        [...(view.plan.get(person.id) ?? [])].flatMap(([day, spans]) =>
          spans.map((span) => ({
            ...rosterShift(day, span, holidayFor(infoOf.get(day)!, person), view.rules),
            pharmacyId: pharmacy.id,
            branchId: branch.id,
            profileId: person.id,
            createdBy: user.id,
          })),
        ),
      );
      if (rows.length > 0) await tx.insert(rosterEntries).values(rows);
      await tx.delete(scheduleShifts).where(eq(scheduleShifts.scheduleId, row.id));
      await tx.update(schedules).set({ status: "approved", approvedAt: now(), approvedBy: user.id }).where(eq(schedules.id, row.id));
      for (const m of view.members.filter((x) => ids.includes(x.id))) {
        await notifyPerson(tx, {
          pharmacyId: pharmacy.id,
          branchId: branch.id,
          userId: m.staff.user?.id ?? null,
          key: `approved:${row.id}`,
          data: { kind: "approved", month },
        });
      }
    });
    refresh();
    return { ok: true, message: t("schedule.approvedNow") };
  });
}

/** Approves a change someone asked for (the roster changes now) or rejects it. */
export async function decideChange(id: string, answer: RequestStatus, branchId: string): Promise<ActionState> {
  const ctx = await managerContext(branchId);
  if ("error" in ctx) return ctx.error;
  const { user, pharmacy, branch, t } = ctx;
  if (!requiredId.safeParse(id).success || (answer !== "approved" && answer !== "rejected")) {
    return { ok: false, message: t("common.notFound") };
  }
  const db = await getDb();
  const [asked] = await db
    .select()
    .from(shiftRequests)
    .where(and(eq(shiftRequests.id, id), eq(shiftRequests.pharmacyId, pharmacy.id), eq(shiftRequests.branchId, branch.id)));
  if (!asked) return { ok: false, message: t("schedule.requestGone") };
  const { day, profileId } = asked;
  const month = day.slice(0, 7);
  const view = await loadSchedule(db, { pharmacyId: pharmacy.id, branch, month, today: `${month}-01` });
  const member = view.members.find((m) => m.id === profileId);
  if (!member) return { ok: false, message: t("schedule.requestGone") };
  const person = member.staff;
  if (person.user?.id === user.id && user.role !== "admin") return { ok: false, message: t("schedule.notYourOwn") };

  return orRefused(async () => {
    await db.transaction(async (tx) => {
      const [taken] = await tx
        .update(shiftRequests)
        .set({ status: answer, decidedBy: user.id, decidedAt: now() })
        .where(and(eq(shiftRequests.id, id), eq(shiftRequests.pharmacyId, pharmacy.id), eq(shiftRequests.status, "waiting")))
        .returning({ id: shiftRequests.id });
      if (!taken) throw new Refused(t("schedule.requestGone"));
      if (answer === "approved") {
        const span = asked.startsAt && asked.endsAt ? choiceSpan("other", null, asked.startsAt, asked.endsAt) : null;
        if (span === "invalid") throw new Refused(t("roster.invalidTime"));
        if (span && (await leaveDays(tx, pharmacy.id, day, day)).get(profileId)) {
          throw new Refused(t("schedule.onLeaveThen", { name: person.name }));
        }
        await replaceDay(tx, t, {
          pharmacyId: pharmacy.id,
          branchId: branch.id,
          userId: user.id,
          person: { profileId, name: person.name, weeklyDayOff: person.weeklyDayOff },
          day,
          shift: span && rosterShift(day, span, isHolidayFor(day, person.weeklyDayOff, view.holidays), view.rules),
        });
      }
      await managersDone(tx, pharmacy.id, `change:${id}`);
      await notifyPerson(tx, {
        pharmacyId: pharmacy.id,
        branchId: branch.id,
        userId: person.user?.id ?? null,
        key: `change:${id}`,
        data: { kind: "change", answer, month, day, time: asked.startsAt ? `${asked.startsAt}–${asked.endsAt}` : null },
      });
    });
    refresh();
    return { ok: true, message: t(answer === "approved" ? "schedule.changeApproved" : "schedule.changeRejected") };
  });
}
