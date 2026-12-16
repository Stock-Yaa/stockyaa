import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { payrollSettings, type PayrollSettings } from "@/db/schema";

/*
 * A pharmacy's payroll rules (Module 4). Every legal rate is a setting with
 * the defaults of the spec (Thai Labour Protection Act and Social Security,
 * 2026), so a change in the law only means editing a setting.
 */

export type PayrollRules = Omit<PayrollSettings, "pharmacyId" | "updatedAt">;

export const DEFAULT_PAYROLL_RULES: PayrollRules = {
  commissionMethod: "own_sales",
  defaultCommissionPct: 1,
  normalHoursDay: 8,
  normalHoursWeek: 48,
  breakAfterHours: 5,
  breakMinutes: 60,
  hourlyRateDays: 30,
  otRate: 1.5,
  holidayRateMonthly: 1,
  holidayRateHourly: 2,
  holidayOtRate: 3,
  otCapWeek: 36,
  ssoEmployeePct: 5,
  ssoEmployerPct: 5,
  ssoCeiling: 17500,
  ssoFloor: 1650,
  ssoIncludeOt: true,
  ssoIncludeHoliday: true,
  ssoIncludeCommission: true,
  dailyRateMethod: "calendar",
  dayOffPeriod: "week",
  dayOffCount: 1,
  graceMinutes: 5,
};

/** The pharmacy's payroll rules, or the defaults when it has never saved any. */
export async function getPayrollRules(db: DbOrTx, pharmacyId: string): Promise<PayrollRules> {
  const [row] = await db.select().from(payrollSettings).where(eq(payrollSettings.pharmacyId, pharmacyId));
  if (!row) return DEFAULT_PAYROLL_RULES;
  const rules: Partial<PayrollSettings> = { ...row };
  delete rules.pharmacyId;
  delete rules.updatedAt;
  return rules as PayrollRules;
}
