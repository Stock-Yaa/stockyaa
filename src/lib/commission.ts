import { and, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { sales, staffProfiles } from "@/db/schema";
import { type BranchScope, inScope } from "./branches";
import { addDays, zonedRange } from "./dates";
import type { PayrollRules } from "./payroll-rules";
import { round2 } from "./utils";

/*
 * Staff commission (Module 4, phase A).
 *
 * Base: a sale's total minus its VAT. A sale counts in the month it was made;
 * when it is refunded, its base is taken off in the month of the refund (so a
 * month that has been paid never changes). Months are calendar months in the
 * pharmacy's time zone.
 *
 * Own sales: each person earns their percent of their own base (sales.user_id),
 * in every branch they sold in. Shop split: each branch's base times the
 * branch's percent makes a pool, shared by the hours people worked there.
 */

export { getPayrollRules, type PayrollRules } from "./payroll-rules";

/** True for a month written as YYYY-MM (2000-01 to 2999-12). */
export function isMonth(value: string | undefined): value is string {
  return typeof value === "string" && /^2\d{3}-(0[1-9]|1[0-2])$/.test(value);
}

/** First and last calendar day of a YYYY-MM month. */
export function monthDays(month: string): { from: string; to: string } {
  const from = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return { from, to: addDays(next, -1) };
}

/** The YYYY-MM month `offset` months from `month` (negative for earlier). */
export function shiftMonth(month: string, offset: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + offset;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

const exVat = sql<number>`coalesce(sum(${sales.total} - ${sales.tax}), 0)`.mapWith(Number);
const saleCount = sql<number>`count(*)`.mapWith(Number);

export type BaseTotals = { amount: number; count: number };

/**
 * Ex-VAT totals in the month, grouped by seller or by branch: of the sales
 * made in it (`made`), or of the sales refunded in it (`refunded`).
 */
async function monthTotals(
  db: DbOrTx,
  scope: BranchScope,
  month: string,
  timeZone: string,
  by: "user" | "branch",
  which: "made" | "refunded",
): Promise<Map<string | null, BaseTotals>> {
  const { from, to } = monthDays(month);
  const { start, end } = zonedRange(from, to, timeZone);
  const key = by === "user" ? sales.userId : sales.branchId;
  const when = which === "made" ? sales.createdAt : sales.refundedAt;
  const rows = await db
    .select({ key, amount: exVat, count: saleCount })
    .from(sales)
    .where(
      and(
        inScope(sales, scope),
        gte(when, start),
        lt(when, end),
        which === "refunded" ? and(eq(sales.status, "refunded"), isNotNull(sales.refundedAt)) : undefined,
      ),
    )
    .groupBy(key);
  return new Map(rows.map((r) => [r.key, { amount: round2(r.amount), count: r.count }]));
}

export type CommissionLine = {
  /** The seller, or null for sales whose user no longer exists. */
  userId: string | null;
  sales: BaseTotals;
  refunds: BaseTotals;
  /** sales − refunds, ex VAT. Negative when refunds of earlier months outweigh this month's sales. */
  base: number;
  /** Percent applied; null when there is no one to pay (unknown seller). */
  pct: number | null;
  commission: number;
};

const NONE: BaseTotals = { amount: 0, count: 0 };

/** Commission of one base at a percent, rounded to the satang. */
export const commissionOf = (base: number, pct: number) => round2((base * pct) / 100);

/**
 * Own-sales commission lines from the month's sales and refunds by seller.
 * `pctOf` gives each person's percent.
 */
export function ownSalesLines(
  made: Map<string | null, BaseTotals>,
  refunded: Map<string | null, BaseTotals>,
  pctOf: (userId: string) => number,
): CommissionLine[] {
  const users = new Set([...made.keys(), ...refunded.keys()]);
  return [...users].map((userId) => {
    const s = made.get(userId) ?? NONE;
    const r = refunded.get(userId) ?? NONE;
    const base = round2(s.amount - r.amount);
    const pct = userId === null ? null : pctOf(userId);
    return { userId, sales: s, refunds: r, base, pct, commission: pct === null ? 0 : commissionOf(base, pct) };
  });
}

/**
 * Shares a pool by hours worked, in satang, so the shares add up to the pool
 * exactly: each gets the rounded-down share and the leftover satang go to
 * the largest remainders. Nobody with hours = nothing shared.
 */
export function splitByHours(pool: number, hours: Map<string, number>): Map<string, number> {
  const worked = [...hours].filter(([, h]) => h > 0);
  const total = worked.reduce((sum, [, h]) => sum + h, 0);
  const result = new Map<string, number>();
  if (total <= 0) return result;
  const satang = Math.round(pool * 100);
  const exact = worked.map(([id, h]) => ({ id, value: (satang * h) / total }));
  const floors = exact.map((e) => ({ ...e, floor: Math.floor(e.value) }));
  let left = satang - floors.reduce((sum, e) => sum + e.floor, 0);
  const byRemainder = [...floors].sort((a, b) => b.value - b.floor - (a.value - a.floor) || a.id.localeCompare(b.id));
  const extra = new Map<string, number>();
  for (const e of byRemainder) {
    if (left <= 0) break;
    extra.set(e.id, 1);
    left -= 1;
  }
  for (const e of floors) result.set(e.id, (e.floor + (extra.get(e.id) ?? 0)) / 100);
  return result;
}

/** The month's own-sales commission in the scope, one line per seller. */
export async function ownSalesCommission(
  db: DbOrTx,
  scope: BranchScope,
  month: string,
  timeZone: string,
  rules: PayrollRules,
): Promise<CommissionLine[]> {
  const made = await monthTotals(db, scope, month, timeZone, "user", "made");
  const refunded = await monthTotals(db, scope, month, timeZone, "user", "refunded");
  const profiles = await db
    .select({ userId: staffProfiles.userId, pct: staffProfiles.commissionPct })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.pharmacyId, scope.pharmacyId), isNotNull(staffProfiles.userId)));
  const pctOf = new Map(profiles.map((p) => [p.userId!, p.pct]));
  return ownSalesLines(made, refunded, (userId) => pctOf.get(userId) ?? rules.defaultCommissionPct);
}

export type BranchPool = { branchId: string; sales: BaseTotals; refunds: BaseTotals; base: number; pct: number; pool: number };

/** The month's shop-split pools, one per branch in the scope with sales or refunds. */
export async function shopSplitPools(
  db: DbOrTx,
  scope: BranchScope,
  month: string,
  timeZone: string,
  rules: PayrollRules,
  branchPct: Map<string, number | null>,
): Promise<BranchPool[]> {
  const made = await monthTotals(db, scope, month, timeZone, "branch", "made");
  const refunded = await monthTotals(db, scope, month, timeZone, "branch", "refunded");
  const ids = new Set([...made.keys(), ...refunded.keys()].filter((id): id is string => id !== null));
  return [...ids].map((branchId) => {
    const s = made.get(branchId) ?? NONE;
    const r = refunded.get(branchId) ?? NONE;
    const base = round2(s.amount - r.amount);
    const pct = branchPct.get(branchId) ?? rules.defaultCommissionPct;
    return { branchId, sales: s, refunds: r, base, pct, pool: commissionOf(base, pct) };
  });
}

export type ShopShare = { profileId: string; minutes: number; amount: number };

/**
 * Each person's share of the branch pools, by the paid minutes they worked
 * in each branch (someone who worked in two branches gets a share of each).
 * A negative pool (refunds outweighing sales) is shared the same way.
 */
export function shopSplitShares(
  pools: Pick<BranchPool, "branchId" | "pool">[],
  hours: { profileId: string; branchId: string; minutes: number }[],
): ShopShare[] {
  const people = new Map<string, ShopShare>();
  for (const row of hours) {
    const person = people.get(row.profileId) ?? { profileId: row.profileId, minutes: 0, amount: 0 };
    person.minutes += row.minutes;
    people.set(row.profileId, person);
  }
  for (const pool of pools) {
    const worked = new Map(hours.filter((h) => h.branchId === pool.branchId).map((h) => [h.profileId, h.minutes]));
    const sign = pool.pool < 0 ? -1 : 1;
    for (const [profileId, amount] of splitByHours(Math.abs(pool.pool), worked)) {
      const person = people.get(profileId)!;
      person.amount = round2(person.amount + sign * amount);
    }
  }
  return [...people.values()].filter((p) => p.minutes > 0);
}
