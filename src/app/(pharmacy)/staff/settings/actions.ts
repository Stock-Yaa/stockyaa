"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { DAILY_RATE_METHODS, DAY_OFF_PERIODS, payrollSettings } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { requirePharmacy } from "@/lib/auth";
import { now } from "@/lib/time";
import { round2 } from "@/lib/utils";
import { checkbox, formToObject } from "@/lib/validation";

const toNumber = (v: unknown) => (typeof v === "string" ? (v.trim() === "" ? undefined : Number(v)) : v);
const num = (min: number, max: number) =>
  z.preprocess(
    toNumber,
    z.number({ error: "common.required" }).min(min, "staffSettings.outOfRange").max(max, "staffSettings.outOfRange"),
  );
const int = (min: number, max: number) =>
  z.preprocess(
    toNumber,
    z
      .number({ error: "common.required" })
      .int("common.invalidNumber")
      .min(min, "staffSettings.outOfRange")
      .max(max, "staffSettings.outOfRange"),
  );

const schema = z
  .object({
    normalHoursDay: num(1, 24),
    normalHoursWeek: num(1, 168),
    breakAfterHours: num(0, 24),
    breakMinutes: int(0, 240),
    hourlyRateDays: int(1, 31),
    graceMinutes: int(0, 120),
    otRate: num(1, 10),
    holidayRateMonthly: num(0, 10),
    holidayRateHourly: num(1, 10),
    holidayOtRate: num(1, 10),
    otCapWeek: num(0, 168),
    dayOffPeriod: z.enum(DAY_OFF_PERIODS, { error: "common.invalidChoice" }),
    dayOffCount: int(0, 31),
    ssoEmployeePct: num(0, 100),
    ssoEmployerPct: num(0, 100),
    ssoCeiling: num(0, 1_000_000),
    ssoFloor: num(0, 1_000_000),
    ssoIncludeOt: checkbox,
    ssoIncludeHoliday: checkbox,
    ssoIncludeCommission: checkbox,
    dailyRateMethod: z.enum(DAILY_RATE_METHODS, { error: "common.invalidChoice" }),
  })
  .superRefine((v, ctx) => {
    if (v.ssoFloor > v.ssoCeiling) {
      ctx.addIssue({ code: "custom", path: ["ssoFloor"], message: "staffSettings.floorAboveCeiling" });
    }
    if (v.dayOffPeriod === "week" && v.dayOffCount > 7) {
      ctx.addIssue({ code: "custom", path: ["dayOffCount"], message: "staffSettings.outOfRange" });
    }
  });

/** Saves the pharmacy's payroll rules (section 3 of the spec). Admins only. */
export async function savePayrollSettings(formData: FormData): Promise<ActionState> {
  const { user, pharmacy } = await requirePharmacy();
  const t = await getT();
  if (user.role !== "admin") return { ok: false, message: t("staff.adminOnly") };
  const parsed = schema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  }
  const v = parsed.data;
  const values = {
    ...v,
    normalHoursDay: round2(v.normalHoursDay),
    normalHoursWeek: round2(v.normalHoursWeek),
    breakAfterHours: round2(v.breakAfterHours),
    otRate: round2(v.otRate),
    holidayRateMonthly: round2(v.holidayRateMonthly),
    holidayRateHourly: round2(v.holidayRateHourly),
    holidayOtRate: round2(v.holidayOtRate),
    otCapWeek: round2(v.otCapWeek),
    ssoEmployeePct: round2(v.ssoEmployeePct),
    ssoEmployerPct: round2(v.ssoEmployerPct),
    ssoCeiling: round2(v.ssoCeiling),
    ssoFloor: round2(v.ssoFloor),
  };
  const db = await getDb();
  await db
    .insert(payrollSettings)
    .values({ pharmacyId: pharmacy.id, ...values })
    .onConflictDoUpdate({ target: payrollSettings.pharmacyId, set: { ...values, updatedAt: now() } });
  revalidatePath("/staff", "layout");
  return { ok: true, message: t("staffSettings.saved") };
}
