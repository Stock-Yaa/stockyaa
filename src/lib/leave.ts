import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { DbOrTx, Tx } from "@/db";
import { LEAVE_KINDS, leavePolicies, leaveRecords, staffEmployments, type LeaveKind } from "@/db/schema";

/*
 * Leave (Module 4, phase C). The kinds the Thai Labour Protection Act makes
 * the employer give, with each pharmacy's entitlements (defaults below, as
 * Oil set them), and how much of a leave is paid.
 */

export type LeavePolicy = {
  kind: LeaveKind;
  /** Days a year the person may take; null = as needed. */
  allowanceDays: number | null;
  /** Of those, days a year that are paid. */
  paidDays: number;
  /** Months of service before the leave is paid (annual leave: after 1 year). */
  minServiceMonths: number;
};

export const LEAVE_DEFAULTS: Record<LeaveKind, LeavePolicy> = {
  // As needed; paid up to 30 working days a year.
  sick: { kind: "sick", allowanceDays: null, paidDays: 30, minServiceMonths: 0 },
  // At least 3 days a year, paid.
  personal: { kind: "personal", allowanceDays: 3, paidDays: 3, minServiceMonths: 0 },
  // At least 6 working days a year after 1 year of work, paid.
  annual: { kind: "annual", allowanceDays: 6, paidDays: 6, minServiceMonths: 12 },
  // 120 days; the employer pays 60.
  maternity: { kind: "maternity", allowanceDays: 120, paidDays: 60, minServiceMonths: 0 },
  // Spouse's childbirth: 15 days, paid.
  paternity: { kind: "paternity", allowanceDays: 15, paidDays: 15, minServiceMonths: 0 },
  unpaid: { kind: "unpaid", allowanceDays: null, paidDays: 0, minServiceMonths: 0 },
};

/** The pharmacy's entitlements: its own rows over the defaults. */
export async function getLeavePolicies(db: DbOrTx, pharmacyId: string): Promise<Record<LeaveKind, LeavePolicy>> {
  const rows = await db.select().from(leavePolicies).where(eq(leavePolicies.pharmacyId, pharmacyId));
  const result = { ...LEAVE_DEFAULTS };
  for (const row of rows) {
    result[row.kind] = {
      kind: row.kind,
      allowanceDays: row.allowanceDays,
      paidDays: row.paidDays,
      minServiceMonths: row.minServiceMonths,
    };
  }
  return result;
}

/** Whole months from `start` to `day` ("2026-01-10" to "2027-01-10" = 12). */
export function monthsBetween(start: string, day: string): number {
  const months = (Number(day.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(day.slice(5, 7)) - Number(start.slice(5, 7));
  return Number(day.slice(8, 10)) >= Number(start.slice(8, 10)) ? months : months - 1;
}

/** Calendar days from `from` to `to`, both counted. */
export function leaveDayCount(from: string, to: string): number {
  const ms = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((ms(to) - ms(from)) / 86_400_000) + 1;
}

/**
 * Days of a new leave that are paid: what is left of the year's paid days,
 * and nothing before the service the policy needs.
 */
export function paidPortion(policy: LeavePolicy, days: number, paidUsed: number, serviceMonths: number | null): number {
  if (policy.paidDays <= 0) return 0;
  if (policy.minServiceMonths > 0 && (serviceMonths === null || serviceMonths < policy.minServiceMonths)) return 0;
  return Math.max(0, Math.min(days, policy.paidDays - paidUsed));
}

/**
 * Writes a leave record, paid from what is left of the year's entitlement.
 * Null when the person already has leave on some of the days.
 */
export async function addLeave(
  tx: Tx,
  input: {
    pharmacyId: string;
    profileId: string;
    kind: LeaveKind;
    startDate: string;
    endDate: string;
    days: number;
    note: string | null;
    createdBy: string;
    /** Months of service on the first day. */
    serviceMonths: number;
  },
): Promise<{ id: string; paidDays: number } | null> {
  const { pharmacyId, profileId, kind, startDate, endDate, days } = input;
  const [overlap] = await tx
    .select({ id: leaveRecords.id })
    .from(leaveRecords)
    .where(
      and(
        eq(leaveRecords.pharmacyId, pharmacyId),
        eq(leaveRecords.profileId, profileId),
        lte(leaveRecords.startDate, endDate),
        gte(leaveRecords.endDate, startDate),
      ),
    )
    .limit(1);
  if (overlap) return null;
  const policies = await getLeavePolicies(tx, pharmacyId);
  const used = await leaveUsed(tx, pharmacyId, startDate.slice(0, 4), [profileId]);
  const paidDays = paidPortion(policies[kind], days, used.get(profileId)?.get(kind)?.paidDays ?? 0, input.serviceMonths);
  const [record] = await tx
    .insert(leaveRecords)
    .values({ pharmacyId, profileId, kind, startDate, endDate, days, paidDays, note: input.note, createdBy: input.createdBy })
    .returning({ id: leaveRecords.id });
  return { id: record.id, paidDays };
}

export type LeaveUse = { days: number; paidDays: number };

/** Leave days taken and paid per person and kind in a calendar year (by start date). */
export async function leaveUsed(
  db: DbOrTx,
  pharmacyId: string,
  year: string,
  profileIds?: string[],
): Promise<Map<string, Map<LeaveKind, LeaveUse>>> {
  const rows = await db
    .select({ profileId: leaveRecords.profileId, kind: leaveRecords.kind, days: leaveRecords.days, paidDays: leaveRecords.paidDays })
    .from(leaveRecords)
    .where(
      and(
        eq(leaveRecords.pharmacyId, pharmacyId),
        gte(leaveRecords.startDate, `${year}-01-01`),
        lte(leaveRecords.startDate, `${year}-12-31`),
        profileIds ? inArray(leaveRecords.profileId, profileIds.length ? profileIds : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ),
    );
  const result = new Map<string, Map<LeaveKind, LeaveUse>>();
  for (const row of rows) {
    const mine = result.get(row.profileId) ?? new Map<LeaveKind, LeaveUse>();
    const use = mine.get(row.kind) ?? { days: 0, paidDays: 0 };
    mine.set(row.kind, { days: use.days + row.days, paidDays: use.paidDays + row.paidDays });
    result.set(row.profileId, mine);
  }
  return result;
}

/** Months of service on `day` in the employment period that covers it; null when not employed. */
export async function serviceMonthsOn(db: DbOrTx, profileId: string, day: string): Promise<number | null> {
  const periods = await db
    .select({ start: staffEmployments.startDate, end: staffEmployments.endDate })
    .from(staffEmployments)
    .where(eq(staffEmployments.profileId, profileId));
  // No period recorded: treat as employed from long ago.
  if (periods.length === 0) return 1200;
  const period = periods.find((p) => p.start <= day && (p.end === null || p.end >= day));
  return period ? monthsBetween(period.start, day) : null;
}

/** Days each person is on leave in `from`..`to`: profile id -> set of days. */
export async function leaveDays(
  db: DbOrTx,
  pharmacyId: string,
  from: string,
  to: string,
): Promise<Map<string, Map<string, LeaveKind>>> {
  const rows = await db
    .select({ profileId: leaveRecords.profileId, kind: leaveRecords.kind, start: leaveRecords.startDate, end: leaveRecords.endDate })
    .from(leaveRecords)
    .where(and(eq(leaveRecords.pharmacyId, pharmacyId), lte(leaveRecords.startDate, to), gte(leaveRecords.endDate, from)));
  const result = new Map<string, Map<string, LeaveKind>>();
  for (const row of rows) {
    const mine = result.get(row.profileId) ?? new Map<string, LeaveKind>();
    for (let day = row.start > from ? row.start : from; day <= row.end && day <= to; day = nextDay(day)) mine.set(day, row.kind);
    result.set(row.profileId, mine);
  }
  return result;
}

function nextDay(day: string): string {
  const d = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + 1));
  return d.toISOString().slice(0, 10);
}

export { LEAVE_KINDS };
