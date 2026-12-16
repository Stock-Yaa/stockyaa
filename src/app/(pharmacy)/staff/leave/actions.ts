"use server";

import { and, eq, gte, lte } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { LEAVE_KINDS, leavePolicies, leaveRecords } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { isCalendarDay } from "@/lib/dates";
import { lockedMonthMessage } from "@/lib/payroll-lock";
import { getLeavePolicies, leaveDayCount, leaveUsed, paidPortion, serviceMonthsOn } from "@/lib/leave";
import { formToObject, optionalText, requiredId } from "@/lib/validation";
import { leavePeople, leaveProfileOf } from "./people";

const PAGES = ["/staff/leave", "/staff/roster"];
const refresh = () => PAGES.forEach((p) => revalidatePath(p));

/** Half days are allowed (0.5). */
const halfDays = (v: number) => Number.isInteger(v * 2);

const leaveSchema = z
  .object({
    person: z.string().min(1, "common.required"),
    kind: z.enum(LEAVE_KINDS, { error: "common.required" }),
    startDate: z.string().refine(isCalendarDay, "common.invalidDate"),
    endDate: z.string().refine(isCalendarDay, "common.invalidDate"),
    days: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
      z.number({ error: "common.invalidNumber" }).positive("common.invalidNumber").refine(halfDays, "common.invalidNumber").nullable(),
    ),
    note: optionalText(300),
  })
  .refine((v) => v.endDate >= v.startDate, { path: ["endDate"], message: "leave.toBeforeFrom" });

/** A manager or admin records leave; the paid part comes from the entitlement left that year. */
export async function recordLeave(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("leave.managersOnly") };
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = leaveSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  const { person, kind, startDate, endDate, note } = parsed.data;
  const span = leaveDayCount(startDate, endDate);
  const days = parsed.data.days ?? span;
  if (days > span) return { ok: false, fieldErrors: { days: t("leave.tooManyDays") } };

  const db = await getDb();
  const people = await leavePeople(db, pharmacy.id, user, branch);
  const profile = await leaveProfileOf(db, pharmacy.id, people, person);
  if (!profile) return { ok: false, fieldErrors: { person: t("common.required") } };
  const [serviceStart, serviceEnd] = await Promise.all([
    serviceMonthsOn(db, profile.profileId, startDate),
    serviceMonthsOn(db, profile.profileId, endDate),
  ]);
  if (serviceStart === null || serviceEnd === null) {
    return { ok: false, fieldErrors: { startDate: t("leave.notEmployed", { name: profile.name }) } };
  }
  // Leave in a month whose payroll is locked would change paid pay.
  const locked = await lockedMonthMessage(db, pharmacy, startDate, endDate);
  if (locked) return { ok: false, fieldErrors: { startDate: locked } };

  const paidDays = await db.transaction(async (tx) => {
    const [overlap] = await tx
      .select({ id: leaveRecords.id })
      .from(leaveRecords)
      .where(
        and(
          eq(leaveRecords.pharmacyId, pharmacy.id),
          eq(leaveRecords.profileId, profile.profileId),
          lte(leaveRecords.startDate, endDate),
          gte(leaveRecords.endDate, startDate),
        ),
      )
      .limit(1);
    if (overlap) return null;
    const policies = await getLeavePolicies(tx, pharmacy.id);
    const used = await leaveUsed(tx, pharmacy.id, startDate.slice(0, 4), [profile.profileId]);
    const paidUsed = used.get(profile.profileId)?.get(kind)?.paidDays ?? 0;
    const paid = paidPortion(policies[kind], days, paidUsed, serviceStart);
    await tx.insert(leaveRecords).values({
      pharmacyId: pharmacy.id,
      profileId: profile.profileId,
      kind,
      startDate,
      endDate,
      days,
      paidDays: paid,
      note,
      createdBy: user.id,
    });
    return paid;
  });
  if (paidDays === null) return { ok: false, fieldErrors: { startDate: t("leave.overlaps", { name: profile.name }) } };
  refresh();
  return { ok: true, message: t("leave.saved", { paid: paidDays, days }) };
}

/** A manager or admin deletes a leave record of someone they manage. */
export async function deleteLeave(id: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("leave.managersOnly") };
  const parsed = requiredId.safeParse(id);
  if (!parsed.success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const [record] = await db
    .select({ id: leaveRecords.id, profileId: leaveRecords.profileId, startDate: leaveRecords.startDate, endDate: leaveRecords.endDate })
    .from(leaveRecords)
    .where(and(eq(leaveRecords.id, parsed.data), eq(leaveRecords.pharmacyId, pharmacy.id)));
  const people = await leavePeople(db, pharmacy.id, user, branch);
  if (!record || !people.some((p) => p.profileId === record.profileId)) return { ok: false, message: t("common.notFound") };
  const locked = await lockedMonthMessage(db, pharmacy, record.startDate, record.endDate);
  if (locked) return { ok: false, message: locked };
  await db.delete(leaveRecords).where(and(eq(leaveRecords.id, record.id), eq(leaveRecords.pharmacyId, pharmacy.id)));
  refresh();
  return { ok: true, message: t("leave.deleted") };
}

const dayAmount = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
  z.number({ error: "common.invalidNumber" }).min(0, "common.mustNotBeNegative").max(366, "common.invalidNumber").refine(halfDays, "common.invalidNumber").nullable(),
);

/** The admin sets the days a year of each kind of leave (the defaults are the legal minimum). */
export async function saveLeavePolicies(formData: FormData): Promise<ActionState> {
  const { user, pharmacy } = await requirePharmacy();
  const t = await getT();
  if (user.role !== "admin") return { ok: false, message: t("roster.adminOnly") };
  const rows: (typeof leavePolicies.$inferInsert)[] = [];
  const fieldErrors: Record<string, string> = {};
  for (const kind of LEAVE_KINDS) {
    if (kind === "unpaid") continue;
    const allowance = dayAmount.safeParse(formData.get(`allowance_${kind}`));
    const paid = dayAmount.safeParse(formData.get(`paid_${kind}`));
    const months = z.coerce.number().int().min(0).max(120).safeParse(formData.get(`months_${kind}`) || 0);
    if (!allowance.success) fieldErrors[`allowance_${kind}`] = t("common.invalidNumber");
    if (!paid.success || paid.data === null) fieldErrors[`paid_${kind}`] = t("common.invalidNumber");
    if (!months.success) fieldErrors[`months_${kind}`] = t("common.invalidNumber");
    if (!allowance.success || !paid.success || paid.data === null || !months.success) continue;
    if (allowance.data !== null && paid.data > allowance.data) {
      fieldErrors[`paid_${kind}`] = t("leave.paidMoreThanAllowance");
      continue;
    }
    rows.push({ pharmacyId: pharmacy.id, kind, allowanceDays: allowance.data, paidDays: paid.data, minServiceMonths: months.data });
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  const db = await getDb();
  await db.transaction(async (tx) => {
    for (const row of rows) {
      await tx
        .insert(leavePolicies)
        .values(row)
        .onConflictDoUpdate({
          target: [leavePolicies.pharmacyId, leavePolicies.kind],
          set: { allowanceDays: row.allowanceDays, paidDays: row.paidDays, minServiceMonths: row.minServiceMonths },
        });
    }
  });
  revalidatePath("/staff/settings");
  revalidatePath("/staff/leave");
  return { ok: true, message: t("leave.policiesSaved") };
}
