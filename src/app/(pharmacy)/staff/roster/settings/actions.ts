"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { branches, openingHourDates, openingHours, shiftTemplates, staffingRules } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { isCalendarDay } from "@/lib/dates";
import { clockSpan, parseClock } from "@/lib/roster";
import { checkbox, formToObject, optionalText, requiredId, requiredText } from "@/lib/validation";

/* Roster settings of the current branch (Module 4, phase C). Admins only. */

const PAGES = ["/staff/roster", "/staff/roster/settings"];
const refresh = () => PAGES.forEach((p) => revalidatePath(p));

async function adminContext(formData: FormData | null, branchId?: string) {
  const ctx = await requirePharmacy();
  const t = await getT();
  if (ctx.user.role !== "admin") return { error: { ok: false, message: t("roster.adminOnly") } as ActionState, t, ctx };
  if ((formData && branchChanged(formData, ctx.branch)) || (branchId !== undefined && branchId !== ctx.branch.id)) {
    return { error: { ok: false, message: t("branches.changedElsewhere") } as ActionState, t, ctx };
  }
  return { error: null, t, ctx };
}

const clockText = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The usual hours of each weekday: open and close times, or closed. */
export async function saveOpeningHours(formData: FormData): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(formData);
  if (error) return error;
  const rows: { weekday: number; opensAt: string | null; closesAt: string | null }[] = [];
  const fieldErrors: Record<string, string> = {};
  for (let weekday = 0; weekday < 7; weekday++) {
    const closed = formData.get(`closed_${weekday}`) === "on";
    const opensAt = clockText(formData.get(`opens_${weekday}`));
    const closesAt = clockText(formData.get(`closes_${weekday}`));
    if (closed) {
      rows.push({ weekday, opensAt: null, closesAt: null });
    } else if (parseClock(opensAt) === null || parseClock(closesAt) === null || !clockSpan(opensAt, closesAt)) {
      fieldErrors[`opens_${weekday}`] = t("roster.hoursInvalid");
    } else {
      rows.push({ weekday, opensAt, closesAt });
    }
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  const db = await getDb();
  await db.transaction(async (tx) => {
    for (const row of rows) {
      await tx
        .insert(openingHours)
        .values({ ...row, pharmacyId: ctx.pharmacy.id, branchId: ctx.branch.id })
        .onConflictDoUpdate({
          target: [openingHours.branchId, openingHours.weekday],
          set: { opensAt: row.opensAt, closesAt: row.closesAt },
        });
    }
  });
  refresh();
  return { ok: true, message: t("roster.hoursSaved") };
}

const wholeNumber = (min: number, max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN),
    z.number({ error: "common.invalidNumber" }).int("common.invalidNumber").min(min, "common.invalidNumber").max(max, "common.invalidNumber"),
  );

const scheduleSchema = z.object({
  // The law gives at least one day off a week, at most six days apart.
  scheduleDaysOff: wholeNumber(4, 15),
  scheduleMaxRun: wholeNumber(1, 6),
  scheduleBreakMinutes: wholeNumber(0, 240),
});

/** How the branch's draft schedules are made. */
export async function saveScheduleSettings(formData: FormData): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(formData);
  if (error) return error;
  const parsed = scheduleSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const db = await getDb();
  await db
    .update(branches)
    .set(parsed.data)
    .where(and(eq(branches.id, ctx.branch.id), eq(branches.pharmacyId, ctx.pharmacy.id)));
  refresh();
  revalidatePath("/staff/schedule");
  revalidatePath("/staff/wishes");
  return { ok: true, message: t("schedule.settingsSaved") };
}

const dateSchema = z.object({
  day: z.string().refine(isCalendarDay, "common.invalidDate"),
  closed: checkbox,
  opensAt: z.string().optional(),
  closesAt: z.string().optional(),
  note: optionalText(200),
});

/** Special hours on one date (or closed), replacing the weekday's. */
export async function saveSpecialDate(formData: FormData): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(formData);
  if (error) return error;
  const parsed = dateSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const { day, closed, note } = parsed.data;
  const opensAt = clockText(parsed.data.opensAt);
  const closesAt = clockText(parsed.data.closesAt);
  if (!closed && !clockSpan(opensAt, closesAt)) return { ok: false, fieldErrors: { opensAt: t("roster.hoursInvalid") } };
  const values = { opensAt: closed ? null : opensAt, closesAt: closed ? null : closesAt, note };
  const db = await getDb();
  await db
    .insert(openingHourDates)
    .values({ ...values, day, pharmacyId: ctx.pharmacy.id, branchId: ctx.branch.id })
    .onConflictDoUpdate({ target: [openingHourDates.branchId, openingHourDates.day], set: values });
  refresh();
  return { ok: true, message: t("roster.specialDateSaved") };
}

export async function deleteSpecialDate(id: string, branchId: string): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(null, branchId);
  if (error) return error;
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const deleted = await db
    .delete(openingHourDates)
    .where(and(eq(openingHourDates.id, id), eq(openingHourDates.pharmacyId, ctx.pharmacy.id), eq(openingHourDates.branchId, ctx.branch.id)))
    .returning({ id: openingHourDates.id });
  if (deleted.length === 0) return { ok: false, message: t("common.notFound") };
  refresh();
  return { ok: true, message: t("common.deleted") };
}

const templateSchema = z.object({
  name: requiredText(60),
  startsAt: z.string(),
  endsAt: z.string(),
  breakMinutes: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? 0 : Number(v)),
    z.number({ error: "common.invalidNumber" }).int("common.invalidNumber").min(0, "common.mustNotBeNegative").max(720, "roster.breakTooLong"),
  ),
});

export async function saveTemplate(formData: FormData): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(formData);
  if (error) return error;
  const parsed = templateSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const startsAt = parsed.data.startsAt.trim();
  const endsAt = parsed.data.endsAt.trim();
  const span = clockSpan(startsAt, endsAt);
  if (!span) return { ok: false, fieldErrors: { startsAt: t("roster.invalidTime") } };
  if (parsed.data.breakMinutes >= span.end - span.start) return { ok: false, fieldErrors: { breakMinutes: t("roster.breakTooLong") } };
  const db = await getDb();
  await db.insert(shiftTemplates).values({
    pharmacyId: ctx.pharmacy.id,
    branchId: ctx.branch.id,
    name: parsed.data.name,
    startsAt,
    endsAt,
    breakMinutes: parsed.data.breakMinutes,
  });
  refresh();
  return { ok: true, message: t("roster.templateSaved") };
}

export async function deleteTemplate(id: string, branchId: string): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(null, branchId);
  if (error) return error;
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const deleted = await db
    .delete(shiftTemplates)
    .where(and(eq(shiftTemplates.id, id), eq(shiftTemplates.pharmacyId, ctx.pharmacy.id), eq(shiftTemplates.branchId, ctx.branch.id)))
    .returning({ id: shiftTemplates.id });
  if (deleted.length === 0) return { ok: false, message: t("common.notFound") };
  refresh();
  return { ok: true, message: t("common.deleted") };
}

const count = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? 0 : Number(v)),
  z.number({ error: "common.invalidNumber" }).int("common.invalidNumber").min(0, "common.mustNotBeNegative").max(50, "common.invalidNumber"),
);
const ruleSchema = z.object({
  slotStart: z.string(),
  slotEnd: z.string(),
  minPeople: count,
  maxPeople: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : Number(v)),
    z.number({ error: "common.invalidNumber" }).int("common.invalidNumber").min(1, "common.invalidNumber").max(50, "common.invalidNumber").nullable(),
  ),
  pharmacists: count,
  assistants: count,
  cashiers: count,
});

/** A staffing rule: the least staff needed in a time slot on some weekdays. */
export async function saveStaffingRule(formData: FormData): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(formData);
  if (error) return error;
  const parsed = ruleSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const weekdays = [...new Set(formData.getAll("weekdays").map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (weekdays.length === 0) return { ok: false, fieldErrors: { weekdays: t("roster.weekdaysRequired") } };
  const slotStart = parsed.data.slotStart.trim();
  const slotEnd = parsed.data.slotEnd.trim();
  const start = parseClock(slotStart);
  const end = parseClock(slotEnd);
  if (start === null || end === null || end <= start) return { ok: false, fieldErrors: { slotStart: t("roster.slotOrder") } };
  const { maxPeople, ...rest } = parsed.data;
  const minPeople = Math.max(rest.minPeople, 1);
  if (maxPeople !== null && maxPeople < minPeople) return { ok: false, fieldErrors: { maxPeople: t("common.invalidNumber") } };
  const db = await getDb();
  await db.insert(staffingRules).values({
    pharmacyId: ctx.pharmacy.id,
    branchId: ctx.branch.id,
    weekdays,
    slotStart,
    slotEnd,
    minPeople,
    maxPeople,
    pharmacists: rest.pharmacists,
    assistants: rest.assistants,
    cashiers: rest.cashiers,
  });
  refresh();
  return { ok: true, message: t("roster.ruleSaved") };
}

export async function deleteStaffingRule(id: string, branchId: string): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(null, branchId);
  if (error) return error;
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const deleted = await db
    .delete(staffingRules)
    .where(and(eq(staffingRules.id, id), eq(staffingRules.pharmacyId, ctx.pharmacy.id), eq(staffingRules.branchId, ctx.branch.id)))
    .returning({ id: staffingRules.id });
  if (deleted.length === 0) return { ok: false, message: t("common.notFound") };
  refresh();
  return { ok: true, message: t("common.deleted") };
}

/** Switches the "pharmacist in every opening hour" rule of the branch. */
export async function setRequirePharmacist(branchId: string, on: boolean): Promise<ActionState> {
  const { error, t, ctx } = await adminContext(null, branchId);
  if (error) return error;
  const db = await getDb();
  await db
    .update(branches)
    .set({ requirePharmacist: on })
    .where(and(eq(branches.id, ctx.branch.id), eq(branches.pharmacyId, ctx.pharmacy.id)));
  refresh();
  revalidatePath("/", "layout");
  return { ok: true, message: t("roster.pharmacistRuleSaved") };
}
