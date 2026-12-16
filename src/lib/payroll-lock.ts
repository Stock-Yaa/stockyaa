import type { DbOrTx } from "@/db";
import { getT } from "@/i18n/server";
import { getFormat } from "./format-server";
import { lockedMonthsBetween } from "./payroll-data";

/**
 * The refusal for a change that touches a month whose payroll is locked
 * (hours, overtime approvals, leave, advances), or null when every month of
 * `from`..`to` (days) is still open. Corrections go into a later month.
 */
export async function lockedMonthMessage(
  db: DbOrTx,
  pharmacy: { id: string; currency: string; timezone: string },
  from: string,
  to: string = from,
): Promise<string | null> {
  const locked = await lockedMonthsBetween(db, pharmacy.id, from, to);
  if (locked.length === 0) return null;
  const [t, f] = await Promise.all([getT(), getFormat(pharmacy)]);
  return t("payroll.monthLocked", { month: f.monthLong(locked[0]) });
}
