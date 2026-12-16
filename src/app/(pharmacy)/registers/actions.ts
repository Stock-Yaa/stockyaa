"use server";

import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { REGISTER_FORMS, registerEntries, registerPrintMarks, users, type Branch } from "@/db/schema";
import { getT } from "@/i18n/server";
import type { ActionState } from "@/lib/action";
import { requirePharmacy, type SessionUser } from "@/lib/auth";
import { isCalendarDay, todayInTimezone } from "@/lib/dates";
import { isPharmacist } from "@/lib/pharmacist-duty";
import { checkPin } from "@/lib/pin";
import { canOpenRegisters, parseSheetParam } from "@/lib/register-queries";
import { formToObject, requiredId } from "@/lib/validation";

/** Admins work on every branch's registers; everyone else on their own branch's. */
function mayUseBranch(
  user: SessionUser,
  ctx: { branch: Branch; branches: Branch[] },
  branchId: string,
): boolean {
  if (!canOpenRegisters(user)) return false;
  if (user.role === "admin") return ctx.branches.some((b) => b.id === branchId);
  return branchId === ctx.branch.id;
}

const day = z.string().refine(isCalendarDay, "common.invalidDate");

const signSchema = z.object({
  branchId: requiredId,
  form: z.enum(REGISTER_FORMS),
  person: requiredId,
  pin: z.string(),
  // Either the ticked entries, or every unchecked entry of the period shown.
  ids: z.string().optional(),
  all: z.string().optional(),
  from: day.optional(),
  to: day.optional(),
  sheet: z.string().optional(),
});

/**
 * A pharmacist marks register entries as checked with their PIN (an internal
 * record; the paper is still signed by hand). Only entries not yet checked
 * change, and a checked entry never changes again.
 */
export async function signEntries(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const t = await getT();
  const parsed = signSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: { person: t("common.required") } };
  const input = parsed.data;
  if (!mayUseBranch(user, { branch, branches }, input.branchId)) return { ok: false, message: t("registers.notAllowed") };

  const db = await getDb();
  const [pharmacist] = await db
    .select({ id: users.id, pharmacistLicense: users.pharmacistLicense })
    .from(users)
    .where(and(eq(users.id, input.person), eq(users.pharmacyId, pharmacy.id), eq(users.isActive, true)))
    .limit(1);
  if (!pharmacist || !isPharmacist(pharmacist)) {
    return { ok: false, fieldErrors: { person: t("registers.onlyPharmacists") } };
  }
  const check = await checkPin(db, {
    pharmacyId: pharmacy.id,
    userId: pharmacist.id,
    pin: input.pin,
    branch: { id: input.branchId },
  });
  if (!check.ok) return { ok: false, fieldErrors: { pin: t(check.error) } };

  const scope = and(
    eq(registerEntries.pharmacyId, pharmacy.id),
    eq(registerEntries.branchId, input.branchId),
    eq(registerEntries.form, input.form),
    isNull(registerEntries.signedAt),
  );
  let where;
  if (input.all === "true") {
    if (!input.from || !input.to) return { ok: false, message: t("common.invalidDate") };
    const sheet = parseSheetParam(input.sheet);
    where = and(
      scope,
      gte(registerEntries.entryDate, input.from),
      lte(registerEntries.entryDate, input.to),
      sheet ? eq(registerEntries.productId, sheet.productId) : undefined,
      sheet ? (sheet.batchId ? eq(registerEntries.batchId, sheet.batchId) : isNull(registerEntries.batchId)) : undefined,
    );
  } else {
    const ids = (input.ids ?? "").split(",").filter((id) => requiredId.safeParse(id).success);
    if (ids.length === 0) return { ok: false, message: t("registers.nothingSelected") };
    where = and(scope, inArray(registerEntries.id, ids.slice(0, 2000)));
  }
  const signed = await db
    .update(registerEntries)
    .set({ signedBy: pharmacist.id, signedAt: new Date() })
    .where(where)
    .returning({ id: registerEntries.id });
  revalidatePath("/registers");
  if (signed.length === 0) return { ok: false, message: t("registers.nothingToCheck") };
  return { ok: true, message: t("registers.checked", { count: signed.length, name: check.user.name }) };
}

const markSchema = z.object({
  branchId: requiredId,
  form: z.enum(REGISTER_FORMS),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  signedOn: day,
});

/** Records that a month of one register was printed and signed by hand. */
export async function markPrinted(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const t = await getT();
  const parsed = markSchema.safeParse(formToObject(formData));
  if (!parsed.success) return { ok: false, fieldErrors: { signedOn: t("common.invalidDate") } };
  const input = parsed.data;
  if (!mayUseBranch(user, { branch, branches }, input.branchId)) return { ok: false, message: t("registers.notAllowed") };
  const today = todayInTimezone(pharmacy.timezone);
  const month = `${input.month}-01`;
  // A month can only be signed off once it is over.
  if (month >= `${today.slice(0, 7)}-01`) return { ok: false, message: t("registers.monthRunning") };
  if (input.signedOn > today || input.signedOn < month) {
    return { ok: false, fieldErrors: { signedOn: t("registers.signedOnInvalid") } };
  }

  const db = await getDb();
  const inserted = await db
    .insert(registerPrintMarks)
    .values({
      pharmacyId: pharmacy.id,
      branchId: input.branchId,
      form: input.form,
      month,
      signedOn: input.signedOn,
      markedBy: user.id,
    })
    .onConflictDoNothing()
    .returning({ id: registerPrintMarks.id });
  revalidatePath("/registers");
  revalidatePath("/notifications");
  if (inserted.length === 0) return { ok: false, message: t("registers.alreadyMarked") };
  return { ok: true, message: t("registers.marked") };
}
