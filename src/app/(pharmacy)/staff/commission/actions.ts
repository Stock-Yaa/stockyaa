"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { COMMISSION_METHODS, branches, payrollSettings, staffProfiles, users } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { requirePharmacy } from "@/lib/auth";
import { listBranches } from "@/lib/branches";
import { now } from "@/lib/time";
import { round2 } from "@/lib/utils";
import { formToObject, requiredId } from "@/lib/validation";

const PAGE = "/staff/commission";

/** A percent from 0 to 100; blank is not allowed. */
const percent = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v),
  z.number({ error: "commission.rateRange" }).min(0, "commission.rateRange").max(100, "commission.rateRange"),
);
/** A percent, or blank for "use the default". */
const optionalPercent = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  percent.nullable(),
);

const rateSchema = z.object({
  userId: requiredId,
  // "default" or a number.
  choice: z.string(),
  customPct: z.string().optional(),
});

/** Sets one person's commission rate, or puts them back on the default. Admins only. */
export async function saveStaffRate(formData: FormData): Promise<ActionState> {
  const { user, pharmacy } = await requirePharmacy();
  const t = await getT();
  if (user.role !== "admin") return { ok: false, message: t("commission.adminOnly") };

  const parsed = rateSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, message: t("common.notFound") };
  let pct: number | null = null;
  if (parsed.data.choice !== "default") {
    const value = percent.safeParse(parsed.data.choice === "other" ? parsed.data.customPct : parsed.data.choice);
    if (!value.success) return { ok: false, fieldErrors: { customPct: t("commission.rateRange") } };
    pct = round2(value.data);
  }

  const db = await getDb();
  // Only a user of this pharmacy.
  const [person] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.id, parsed.data.userId), eq(users.pharmacyId, pharmacy.id)));
  if (!person) return { ok: false, message: t("common.notFound") };

  await db
    .insert(staffProfiles)
    .values({ pharmacyId: pharmacy.id, userId: person.id, name: person.name, commissionPct: pct })
    .onConflictDoUpdate({
      target: staffProfiles.userId,
      set: { commissionPct: pct },
      // The unique index is on user_id alone; never touch another pharmacy's row.
      setWhere: eq(staffProfiles.pharmacyId, pharmacy.id),
    });
  revalidatePath(PAGE);
  return { ok: true, message: t("commission.rateSaved") };
}

const settingsSchema = z.object({
  commissionMethod: z.enum(COMMISSION_METHODS, { error: "settings.invalidOption" }),
  defaultCommissionPct: percent,
});

/** Saves the commission method, the default rate and each branch's shop-split rate. Admins only. */
export async function saveCommissionSettings(formData: FormData): Promise<ActionState> {
  const { user, pharmacy } = await requirePharmacy();
  const t = await getT();
  if (user.role !== "admin") return { ok: false, message: t("commission.adminOnly") };

  const parsed = settingsSchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  }
  const db = await getDb();
  const all = await listBranches(db, pharmacy.id);
  // One field per branch of this pharmacy: branchPct_<id>.
  const branchRates: { id: string; pct: number | null }[] = [];
  const fieldErrors: Record<string, string> = {};
  for (const branch of all) {
    const name = `branchPct_${branch.id}`;
    if (!formData.has(name)) continue;
    const value = optionalPercent.safeParse(formData.get(name));
    if (!value.success) fieldErrors[name] = t("commission.rateRange");
    else branchRates.push({ id: branch.id, pct: value.data === null ? null : round2(value.data) });
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  const values = {
    commissionMethod: parsed.data.commissionMethod,
    defaultCommissionPct: round2(parsed.data.defaultCommissionPct),
  };
  await db.transaction(async (tx) => {
    await tx
      .insert(payrollSettings)
      .values({ pharmacyId: pharmacy.id, ...values })
      .onConflictDoUpdate({ target: payrollSettings.pharmacyId, set: { ...values, updatedAt: now() } });
    for (const rate of branchRates) {
      await tx
        .update(branches)
        .set({ shopCommissionPct: rate.pct })
        .where(and(eq(branches.id, rate.id), eq(branches.pharmacyId, pharmacy.id)));
    }
  });
  revalidatePath(PAGE);
  return { ok: true, message: t("commission.settingsSaved") };
}
