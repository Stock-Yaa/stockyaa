import type { PayrollLineKind, PayrollStatus } from "@/db/schema";
import type { PayLine } from "@/lib/payroll";
import { round2 } from "@/lib/utils";

/* Shared by the payroll page, the payslip and the downloads. */

export const STATUS_TONE: Record<PayrollStatus, "muted" | "info" | "success"> = {
  draft: "muted",
  reviewed: "info",
  locked: "success",
};

/** Sum of a payslip's lines of these kinds. */
export function sumKinds(lines: readonly PayLine[], kinds: readonly PayrollLineKind[]): number {
  return round2(lines.filter((l) => kinds.includes(l.kind)).reduce((sum, l) => sum + l.amount, 0));
}

/** A deduction (stored negative) shown as a positive amount; never "-0". */
export const taken = (amount: number) => (amount === 0 ? 0 : -amount);

/** The payroll table's columns: which line kinds each one adds up. */
export const COLUMNS = {
  base: ["base", "unpaid_leave", "hourly", "paid_leave"],
  ot: ["ot", "holiday", "holiday_ot"],
  commission: ["commission"],
  other: ["addition", "adjustment"],
  sso: ["sso"],
  advances: ["advance"],
  tax: ["wht"],
  deductions: ["deduction"],
} satisfies Record<string, PayrollLineKind[]>;
