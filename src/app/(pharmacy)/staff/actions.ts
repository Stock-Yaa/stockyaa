"use server";

import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import {
  OT_MODES,
  PAY_TYPES,
  STAFF_POSITIONS,
  WHT_TYPES,
  branches,
  otRateHistory,
  salaryHistory,
  staffEmployments,
  staffProfiles,
  users,
} from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { writeAudit } from "@/lib/audit";
import { requirePharmacy } from "@/lib/auth";
import { isNationalId, normaliseNationalId } from "@/lib/national-id";
import { hashPin, pinField } from "@/lib/pin";
import { profileForUser } from "@/lib/time-clock";
import { round2 } from "@/lib/utils";
import {
  checkbox,
  formToObject,
  optionalDate,
  optionalId,
  optionalText,
} from "@/lib/validation";
import { isCalendarDay } from "@/lib/dates";

const PAGE = "/staff";

/** Thrown inside the transaction to undo it and answer with `state`. */
class Rollback extends Error {
  constructor(readonly state: ActionState) {
    super("rollback");
  }
}

// A field the form does not show (no PIN for a user with a login, no tax
// figure when there is no tax) is sent as nothing: the same as blank.
const blankToNull = (v: unknown) =>
  v === undefined || (typeof v === "string" && v.trim() === "") ? null : v;
const toNumber = (v: unknown) =>
  v === undefined ? null : typeof v === "string" ? (v.trim() === "" ? null : Number(v)) : v;

// A fixed overtime rate per hour; blank = none.
const otAmount = z.preprocess(
  toNumber,
  z
    .number({ error: "common.invalidNumber" })
    .min(0.01, "common.mustBePositive")
    .max(100_000, "common.invalidNumber")
    .nullable(),
);

const schema = z
  .object({
    person: z.string(),
    name: optionalText(120),
    branchId: optionalId,
    weeklyDayOff: z.preprocess(
      toNumber,
      z
        .number()
        .int()
        .min(0, "common.invalidChoice")
        .max(6, "common.invalidChoice")
        .nullable(),
    ),
    startDate: z.preprocess(
      blankToNull,
      z
        .string({ error: "staff.startRequired" })
        .refine(isCalendarDay, "common.invalidDate"),
    ),
    endDate: optionalDate,
    newPeriod: checkbox,
    payType: z.enum(PAY_TYPES, { error: "common.invalidChoice" }),
    payAmount: z.preprocess(
      toNumber,
      z
        .number({ error: "common.invalidNumber" })
        .min(0, "common.mustNotBeNegative")
        .max(10_000_000, "common.invalidNumber")
        .nullable(),
    ),
    payFrom: optionalDate,
    otMode: z.enum(OT_MODES, { error: "common.invalidChoice" }),
    otRate: otAmount,
    otHolidayRate: otAmount,
    otFrom: optionalDate,
    inSso: checkbox,
    nationalId: z.preprocess(
      (v) => blankToNull(typeof v === "string" ? normaliseNationalId(v) : v),
      z.string().refine(isNationalId, "staff.nationalIdInvalid").nullable(),
    ),
    whtType: z.enum(WHT_TYPES, { error: "common.invalidChoice" }),
    whtValue: z.preprocess(
      toNumber,
      z
        .number({ error: "common.invalidNumber" })
        .min(0, "common.mustNotBeNegative")
        .nullable(),
    ),
    bankName: optionalText(100),
    bankAccount: optionalText(50),
    pin: z.preprocess(blankToNull, pinField.nullable()),
  })
  .superRefine((v, ctx) => {
    if (v.endDate && v.endDate < v.startDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "staff.endBeforeStart",
      });
    }
    if (v.otMode === "fixed" && v.otRate === null) {
      ctx.addIssue({
        code: "custom",
        path: ["otRate"],
        message: "common.required",
      });
    }
    if (v.whtType !== "none" && v.whtValue === null) {
      ctx.addIssue({
        code: "custom",
        path: ["whtValue"],
        message: "common.required",
      });
    }
    if (v.whtType === "percent" && (v.whtValue ?? 0) > 100) {
      ctx.addIssue({
        code: "custom",
        path: ["whtValue"],
        message: "staff.percentRange",
      });
    }
  });

/**
 * Saves a staff profile (Module 4, phase B): job, employment period, pay
 * and overtime rate from a date, social security, withholding tax and bank. `person` is
 * "u:<user id>", "p:<profile id>" (no login) or "new" (no login). Admins only.
 */
export async function saveStaffProfile(
  formData: FormData,
): Promise<ActionState> {
  const { user, pharmacy } = await requirePharmacy();
  const t = await getT();
  if (user.role !== "admin")
    return { ok: false, message: t("staff.adminOnly") };
  const parsed = schema.safeParse({
    ...formToObject(formData),
    positions: undefined,
  });
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)),
    };
  }
  const v = parsed.data;
  const positions = formData
    .getAll("positions")
    .filter((p): p is (typeof STAFF_POSITIONS)[number] =>
      STAFF_POSITIONS.includes(p as never),
    );

  const db = await getDb();
  const match = /^(u|p):([0-9a-f-]{36})$/i.exec(v.person);
  const kind =
    v.person === "new"
      ? "new"
      : match?.[1] === "u"
        ? "user"
        : match
          ? "profile"
          : null;
  if (!kind) return { ok: false, message: t("common.notFound") };
  if (kind !== "user" && !v.name)
    return { ok: false, fieldErrors: { name: t("common.required") } };
  if (v.branchId) {
    const [found] = await db
      .select({ id: branches.id })
      .from(branches)
      .where(
        and(eq(branches.id, v.branchId), eq(branches.pharmacyId, pharmacy.id)),
      );
    if (!found)
      return {
        ok: false,
        fieldErrors: { branchId: t("common.invalidChoice") },
      };
  }

  const pinHash = kind !== "user" && v.pin ? await hashPin(v.pin) : null;

  let result: ActionState;
  try {
    result = await db.transaction(async (tx): Promise<ActionState> => {
      // The profile: a user's (made if missing), one without a login, or a new one.
      let profileId: string;
      if (kind === "user") {
        const [person] = await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(
            and(
              eq(users.id, match![2]),
              eq(users.pharmacyId, pharmacy.id),
              ne(users.role, "superadmin"),
            ),
          );
        if (!person)
          throw new Rollback({ ok: false, message: t("common.notFound") });
        profileId = await profileForUser(tx, pharmacy.id, person);
      } else if (kind === "profile") {
        const [found] = await tx
          .select({ id: staffProfiles.id })
          .from(staffProfiles)
          .where(
            and(
              eq(staffProfiles.id, match![2]),
              eq(staffProfiles.pharmacyId, pharmacy.id),
              isNull(staffProfiles.userId),
            ),
          );
        if (!found)
          throw new Rollback({ ok: false, message: t("common.notFound") });
        profileId = found.id;
      } else {
        const [created] = await tx
          .insert(staffProfiles)
          .values({ pharmacyId: pharmacy.id, name: v.name! })
          .returning({ id: staffProfiles.id });
        profileId = created.id;
      }

      await tx
        .update(staffProfiles)
        .set({
          ...(kind !== "user" ? { name: v.name!, branchId: v.branchId } : {}),
          positions,
          weeklyDayOff: v.weeklyDayOff,
          inSso: v.inSso,
          nationalId: v.nationalId,
          whtType: v.whtType,
          whtValue: v.whtType === "none" ? null : round2(v.whtValue ?? 0),
          bankName: v.bankName,
          bankAccount: v.bankAccount,
          ...(pinHash ? { pinHash, pinFailures: 0, pinLockedUntil: null } : {}),
        })
        .where(
          and(
            eq(staffProfiles.id, profileId),
            eq(staffProfiles.pharmacyId, pharmacy.id),
          ),
        );

      // Employment: the latest period is edited, or a new one starts (rejoining).
      const periods = await tx
        .select()
        .from(staffEmployments)
        .where(
          and(
            eq(staffEmployments.profileId, profileId),
            eq(staffEmployments.pharmacyId, pharmacy.id),
          ),
        )
        .orderBy(desc(staffEmployments.startDate));
      const [latest, previous] = periods;
      if (v.newPeriod && latest) {
        if (!latest.endDate)
          throw new Rollback({
            ok: false,
            fieldErrors: { startDate: t("staff.stillEmployed") },
          });
        if (v.startDate <= latest.endDate)
          throw new Rollback({
            ok: false,
            fieldErrors: { startDate: t("staff.overlapsPeriod") },
          });
        const [created] = await tx
          .insert(staffEmployments)
          .values({
            pharmacyId: pharmacy.id,
            profileId,
            startDate: v.startDate,
            endDate: v.endDate,
          })
          .returning();
        await writeAudit(tx, {
          pharmacyId: pharmacy.id,
          entity: "employment",
          entityId: created.id,
          action: "create",
          after: { startDate: created.startDate, endDate: created.endDate },
          userId: user.id,
        });
      } else if (latest) {
        if (previous?.endDate && v.startDate <= previous.endDate) {
          throw new Rollback({
            ok: false,
            fieldErrors: { startDate: t("staff.overlapsPeriod") },
          });
        }
        if (latest.startDate !== v.startDate || latest.endDate !== v.endDate) {
          await tx
            .update(staffEmployments)
            .set({ startDate: v.startDate, endDate: v.endDate })
            .where(eq(staffEmployments.id, latest.id));
          await writeAudit(tx, {
            pharmacyId: pharmacy.id,
            entity: "employment",
            entityId: latest.id,
            action: "update",
            before: { startDate: latest.startDate, endDate: latest.endDate },
            after: { startDate: v.startDate, endDate: v.endDate },
            userId: user.id,
          });
        }
      } else {
        const [created] = await tx
          .insert(staffEmployments)
          .values({
            pharmacyId: pharmacy.id,
            profileId,
            startDate: v.startDate,
            endDate: v.endDate,
          })
          .returning();
        await writeAudit(tx, {
          pharmacyId: pharmacy.id,
          entity: "employment",
          entityId: created.id,
          action: "create",
          after: { startDate: created.startDate, endDate: created.endDate },
          userId: user.id,
        });
      }

      // Pay: a new rate from a date. The same type and amount as the rate in
      // effect on that date changes nothing; a second change on one date replaces it.
      if (v.payAmount !== null) {
        const amount = round2(v.payAmount);
        const from =
          v.payFrom ??
          (periods.length === 0 || v.newPeriod ? v.startDate : null);
        if (!from)
          throw new Rollback({
            ok: false,
            fieldErrors: { payFrom: t("staff.payFromRequired") },
          });
        const rates = await tx
          .select()
          .from(salaryHistory)
          .where(
            and(
              eq(salaryHistory.profileId, profileId),
              eq(salaryHistory.pharmacyId, pharmacy.id),
            ),
          )
          .orderBy(desc(salaryHistory.effectiveFrom));
        const inEffect = rates.find((r) => r.effectiveFrom <= from);
        const sameDay = rates.find((r) => r.effectiveFrom === from);
        if (
          !inEffect ||
          inEffect.payType !== v.payType ||
          inEffect.amount !== amount
        ) {
          if (sameDay) {
            await tx
              .update(salaryHistory)
              .set({ payType: v.payType, amount, setBy: user.id })
              .where(eq(salaryHistory.id, sameDay.id));
          } else {
            await tx
              .insert(salaryHistory)
              .values({
                pharmacyId: pharmacy.id,
                profileId,
                payType: v.payType,
                amount,
                effectiveFrom: from,
                setBy: user.id,
              });
          }
          await writeAudit(tx, {
            pharmacyId: pharmacy.id,
            entity: "salary",
            entityId: profileId,
            action: sameDay ? "update" : "create",
            before: sameDay
              ? {
                  payType: sameDay.payType,
                  amount: sameDay.amount,
                  effectiveFrom: from,
                }
              : null,
            after: { payType: v.payType, amount, effectiveFrom: from },
            userId: user.id,
          });
        }
      }

      // Overtime rate: from a date, like pay. No row means the settings'
      // multiples, so the default is only stored to end a fixed rate. A rate
      // below the legal minimum is warned about in the form, never refused.
      const ot =
        v.otMode === "fixed"
          ? {
              mode: v.otMode,
              rate: round2(v.otRate ?? 0),
              holidayRate:
                v.otHolidayRate === null ? null : round2(v.otHolidayRate),
            }
          : { mode: v.otMode, rate: null, holidayRate: null };
      const otRows = await tx
        .select()
        .from(otRateHistory)
        .where(
          and(
            eq(otRateHistory.profileId, profileId),
            eq(otRateHistory.pharmacyId, pharmacy.id),
          ),
        )
        .orderBy(desc(otRateHistory.effectiveFrom));
      const otFrom =
        v.otFrom ??
        (periods.length === 0 || v.newPeriod ? v.startDate : null);
      if (!otFrom && (ot.mode === "fixed" || otRows.length > 0))
        throw new Rollback({
          ok: false,
          fieldErrors: { otFrom: t("staff.otFromRequired") },
        });
      if (otFrom) {
        const inEffect = otRows.find((r) => r.effectiveFrom <= otFrom);
        const sameDay = otRows.find((r) => r.effectiveFrom === otFrom);
        if (
          (inEffect?.mode ?? "multiplier") !== ot.mode ||
          (inEffect?.rate ?? null) !== ot.rate ||
          (inEffect?.holidayRate ?? null) !== ot.holidayRate
        ) {
          if (sameDay) {
            await tx
              .update(otRateHistory)
              .set({ ...ot, setBy: user.id })
              .where(eq(otRateHistory.id, sameDay.id));
          } else {
            await tx.insert(otRateHistory).values({
              ...ot,
              pharmacyId: pharmacy.id,
              profileId,
              effectiveFrom: otFrom,
              setBy: user.id,
            });
          }
          await writeAudit(tx, {
            pharmacyId: pharmacy.id,
            entity: "ot_rate",
            entityId: profileId,
            action: sameDay ? "update" : "create",
            before: inEffect
              ? {
                  mode: inEffect.mode,
                  rate: inEffect.rate,
                  holidayRate: inEffect.holidayRate,
                  effectiveFrom: inEffect.effectiveFrom,
                }
              : null,
            after: { ...ot, effectiveFrom: otFrom },
            userId: user.id,
          });
        }
      }
      return { ok: true, message: t("staff.saved") };
    });
  } catch (error) {
    if (error instanceof Rollback) return error.state;
    throw error;
  }
  if (result?.ok) revalidatePath(PAGE);
  return result;
}
