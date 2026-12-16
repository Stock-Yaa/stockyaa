"use server";

import { and, eq, gte, lte } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { publicHolidays } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { requirePharmacy } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-error";
import { isCalendarDay } from "@/lib/dates";
import { formToObject, requiredId, requiredText } from "@/lib/validation";

/* The pharmacy's public holiday calendar (Module 4, phase C): one for every branch. Admins only. */

const PAGES = ["/staff/holidays", "/staff/roster"];
const refresh = () => PAGES.forEach((p) => revalidatePath(p));

async function adminOnly() {
  const ctx = await requirePharmacy();
  const t = await getT();
  return { ctx, t, error: ctx.user.role === "admin" ? null : ({ ok: false, message: t("roster.adminOnly") } as ActionState) };
}

const holidaySchema = z.object({
  day: z.string().refine(isCalendarDay, "common.invalidDate"),
  name: requiredText(100),
});

export async function addHoliday(formData: FormData): Promise<ActionState> {
  const { ctx, t, error } = await adminOnly();
  if (error) return error;
  const parsed = holidaySchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const db = await getDb();
  try {
    await db.insert(publicHolidays).values({ pharmacyId: ctx.pharmacy.id, ...parsed.data });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, fieldErrors: { day: t("roster.holidayExists") } };
    throw e;
  }
  refresh();
  return { ok: true, message: t("roster.holidaySaved") };
}

export async function deleteHoliday(id: string): Promise<ActionState> {
  const { ctx, t, error } = await adminOnly();
  if (error) return error;
  const parsed = requiredId.safeParse(id);
  if (!parsed.success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const [gone] = await db
    .delete(publicHolidays)
    .where(and(eq(publicHolidays.id, parsed.data), eq(publicHolidays.pharmacyId, ctx.pharmacy.id)))
    .returning({ id: publicHolidays.id });
  if (!gone) return { ok: false, message: t("common.notFound") };
  refresh();
  return { ok: true, message: t("common.deleted") };
}

/** Copies a year's holidays to the next year on the same dates (29 Feb is skipped). */
export async function copyHolidayYear(fromYear: number): Promise<ActionState> {
  const { ctx, t, error } = await adminOnly();
  if (error) return error;
  if (!Number.isInteger(fromYear) || fromYear < 2000 || fromYear > 2100) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const rows = await db
    .select({ day: publicHolidays.day, name: publicHolidays.name })
    .from(publicHolidays)
    .where(
      and(
        eq(publicHolidays.pharmacyId, ctx.pharmacy.id),
        gte(publicHolidays.day, `${fromYear}-01-01`),
        lte(publicHolidays.day, `${fromYear}-12-31`),
      ),
    );
  const values = rows
    .map((r) => ({ pharmacyId: ctx.pharmacy.id, day: `${fromYear + 1}${r.day.slice(4)}`, name: r.name }))
    .filter((r) => isCalendarDay(r.day));
  const added =
    values.length === 0
      ? []
      : await db.insert(publicHolidays).values(values).onConflictDoNothing().returning({ id: publicHolidays.id });
  refresh();
  return { ok: true, message: t("roster.copiedHolidays", { count: added.length }) };
}
