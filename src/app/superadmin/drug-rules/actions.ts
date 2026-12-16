"use server";

import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { FORM_GROUPS, REGULATORY_FLAGS, regulatoryIngredientFlags, saleLimitRules } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { requireSuperAdmin } from "@/lib/auth";
import { nonNegativeInt, optionalId, optionalText, requiredId, requiredText } from "@/lib/validation";

/*
 * The platform-wide drug rules (Module 5): the sale limits and the ingredient
 * list that gives products their regulatory flags. Super admin only; a change
 * applies to every pharmacy at once. Sales already made keep their flags.
 */

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optionalLimit = z.preprocess(
  blankToNull,
  nonNegativeInt.refine((v) => v >= 1 && v <= 100_000, "common.invalidNumber").nullable(),
);

const limitSchema = z.object({
  id: optionalId,
  flag: z.enum(REGULATORY_FLAGS, { error: "common.invalidChoice" }),
  formGroup: z.enum(FORM_GROUPS, { error: "common.invalidChoice" }),
  maxUnits: optionalLimit,
  maxVolumeMl: optionalLimit,
  minBuyerAge: z.preprocess(
    blankToNull,
    nonNegativeInt.refine((v) => v >= 1 && v <= 120, "common.invalidNumber").nullable(),
  ),
  messageTh: requiredText(500),
  messageEn: requiredText(500),
  sourceNote: optionalText(300),
});

function refresh() {
  revalidatePath("/superadmin/drug-rules");
  // The till and the products' limit list read the rules.
  revalidatePath("/pos");
  revalidatePath("/products", "layout");
}

/** Adds a sale limit, or updates one when the form carries an `id`. */
export async function saveLimitRule(formData: FormData): Promise<ActionState> {
  await requireSuperAdmin();
  const t = await getT();
  const parsed = limitSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  }
  const { id, ...values } = parsed.data;
  if (values.maxUnits === null && values.maxVolumeMl === null && values.minBuyerAge === null) {
    return { ok: false, fieldErrors: { maxUnits: t("saleLimits.needsALimit") } };
  }
  const db = await getDb();
  // One rule per flag and dosage form: they would otherwise both apply.
  const [taken] = await db
    .select({ id: saleLimitRules.id })
    .from(saleLimitRules)
    .where(
      and(
        eq(saleLimitRules.flag, values.flag),
        eq(saleLimitRules.formGroup, values.formGroup),
        ...(id ? [ne(saleLimitRules.id, id)] : []),
      ),
    )
    .limit(1);
  if (taken) return { ok: false, fieldErrors: { formGroup: t("saleLimits.duplicateRule") } };

  if (id) {
    const updated = await db
      .update(saleLimitRules)
      .set(values)
      .where(eq(saleLimitRules.id, id))
      .returning({ id: saleLimitRules.id });
    if (updated.length === 0) return { ok: false, message: t("common.notFound") };
  } else {
    await db.insert(saleLimitRules).values(values);
  }
  refresh();
  return { ok: true, message: t(id ? "common.updated" : "common.created") };
}

/** Switches a sale limit on or off (kept, so it can be switched back). */
export async function setLimitRuleActive(id: string, active: boolean): Promise<ActionState> {
  await requireSuperAdmin();
  const t = await getT();
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const updated = await db
    .update(saleLimitRules)
    .set({ active })
    .where(eq(saleLimitRules.id, id))
    .returning({ id: saleLimitRules.id });
  if (updated.length === 0) return { ok: false, message: t("common.notFound") };
  refresh();
  return { ok: true, message: t("common.updated") };
}

const ingredientSchema = z.object({
  ingredient: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
    requiredText(100),
  ),
  flag: z.enum(REGULATORY_FLAGS, { error: "common.invalidChoice" }),
  formGroup: z.enum(FORM_GROUPS, { error: "common.invalidChoice" }),
  sourceNote: optionalText(300),
});

/** Adds an ingredient to the list that gives products a regulatory flag. */
export async function addIngredientFlag(formData: FormData): Promise<ActionState> {
  await requireSuperAdmin();
  const t = await getT();
  const parsed = ingredientSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  }
  const db = await getDb();
  const added = await db
    .insert(regulatoryIngredientFlags)
    .values(parsed.data)
    .onConflictDoNothing()
    .returning({ id: regulatoryIngredientFlags.id });
  if (added.length === 0) return { ok: false, fieldErrors: { ingredient: t("saleLimits.duplicateIngredient") } };
  refresh();
  return { ok: true, message: t("common.created") };
}

/** Switches an ingredient rule on or off. */
export async function setIngredientFlagActive(id: string, active: boolean): Promise<ActionState> {
  await requireSuperAdmin();
  const t = await getT();
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const updated = await db
    .update(regulatoryIngredientFlags)
    .set({ active })
    .where(eq(regulatoryIngredientFlags.id, id))
    .returning({ id: regulatoryIngredientFlags.id });
  if (updated.length === 0) return { ok: false, message: t("common.notFound") };
  refresh();
  return { ok: true, message: t("common.updated") };
}
