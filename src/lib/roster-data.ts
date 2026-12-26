import { and, asc, eq, gte, inArray, lte, ne, notInArray } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  openingHourDates,
  openingHours,
  otRateHistory,
  publicHolidays,
  rosterEntries,
  salaryHistory,
  shiftTemplates,
  staffEmployments,
  staffingRules,
  staffProfiles,
  users,
  type PayType,
  type RosterEntry,
  type StaffPosition,
  type User,
} from "@/db/schema";
import { worksInBranch } from "./branches";
import { isPharmacist } from "./pharmacist-duty";
import type { PayrollRules } from "./payroll-rules";
import {
  capMinutes,
  classifyShift,
  plusDays,
  rowOn,
  weekdayOf,
  weekStartOf,
  type HoursRow,
  type OtRow,
  type RosterPerson,
  type SlotRule,
} from "./roster";
import type { PersonKey } from "./time-clock";

/* Roster data from the database (Module 4, phase C). Server-side. */

export type RosterStaff = RosterPerson & {
  key: PersonKey;
  /** Null for a user who has no staff profile yet (made when first rostered). */
  profileIdOrNull: string | null;
  /** Their login, if they have one. */
  user: { id: string; role: User["role"] } | null;
  /** The branch they mainly work in; null = none set. */
  mainBranchId: string | null;
  weeklyDayOff: number | null;
  periods: { start: string; end: string | null }[];
  /** Pay in force on each date: the latest row on or before it. */
  pay: { payType: PayType; amount: number; from: string }[];
  /** How overtime is paid from each date; none = the settings' multiples. */
  ot: OtRow[];
  /** Place in the pharmacy by when the profile was made: keeps a person's colour the same everywhere. */
  order: number;
};

/** Whether the person is employed on `day` (no period recorded = not set up yet, allowed). */
export function employedOnDay(person: Pick<RosterStaff, "periods">, day: string): boolean {
  return person.periods.length === 0 || person.periods.some((p) => p.start <= day && (p.end === null || p.end >= day));
}

/** The pay in force on `day`, if any. */
export function payOn(person: Pick<RosterStaff, "pay">, day: string): { payType: PayType; amount: number } | null {
  return rowOn(person.pay, day);
}

/**
 * People who can be rostered in a branch: its users and the admins, people
 * without a login of the branch (or of none), and anyone already rostered
 * there in the period (someone lent from another branch).
 */
export async function rosterStaff(
  db: DbOrTx,
  pharmacyId: string,
  branchId: string,
  rosteredProfileIds: readonly string[],
): Promise<RosterStaff[]> {
  const userRows = await db
    .select({ id: users.id, name: users.name, license: users.pharmacistLicense, role: users.role, branchId: users.branchId })
    .from(users)
    .where(
      and(
        eq(users.pharmacyId, pharmacyId),
        eq(users.isActive, true),
        ne(users.role, "superadmin"),
        worksInBranch(branchId),
      ),
    )
    .orderBy(asc(users.name));
  const profileRows = await db
    .select({
      id: staffProfiles.id,
      userId: staffProfiles.userId,
      name: staffProfiles.name,
      branchId: staffProfiles.branchId,
      positions: staffProfiles.positions,
      weeklyDayOff: staffProfiles.weeklyDayOff,
      userName: users.name,
      license: users.pharmacistLicense,
      userActive: users.isActive,
      userRole: users.role,
      userBranchId: users.branchId,
      createdAt: staffProfiles.createdAt,
    })
    .from(staffProfiles)
    .leftJoin(users, eq(users.id, staffProfiles.userId))
    .where(eq(staffProfiles.pharmacyId, pharmacyId));
  const profileOfUser = new Map(profileRows.filter((p) => p.userId).map((p) => [p.userId!, p]));
  const rostered = new Set(rosteredProfileIds);

  const chosen: (Pick<RosterStaff, "key" | "name" | "user" | "mainBranchId"> & {
    license: string | null;
    profile: (typeof profileRows)[number] | null;
  })[] = [];
  const seen = new Set<string>();
  for (const u of userRows) {
    const profile = profileOfUser.get(u.id) ?? null;
    chosen.push({
      key: `u:${u.id}`,
      name: u.name,
      license: u.license,
      profile,
      user: { id: u.id, role: u.role },
      mainBranchId: u.branchId,
    });
    if (profile) seen.add(profile.id);
  }
  for (const p of profileRows) {
    if (seen.has(p.id)) continue;
    const ofBranch = !p.userId && (p.branchId === null || p.branchId === branchId);
    if (!ofBranch && !rostered.has(p.id)) continue;
    if (p.userId && p.userActive === false && !rostered.has(p.id)) continue;
    chosen.push({
      key: p.userId ? `u:${p.userId}` : `p:${p.id}`,
      name: p.userName ?? p.name,
      license: p.license,
      profile: p,
      user: p.userId && p.userRole ? { id: p.userId, role: p.userRole } : null,
      mainBranchId: p.userId ? p.userBranchId : p.branchId,
    });
    seen.add(p.id);
  }

  const ids = chosen.flatMap((c) => (c.profile ? [c.profile.id] : []));
  const [periods, pays, ots] = ids.length
    ? [
        await db
          .select({ profileId: staffEmployments.profileId, start: staffEmployments.startDate, end: staffEmployments.endDate })
          .from(staffEmployments)
          .where(inArray(staffEmployments.profileId, ids)),
        await db
          .select({
            profileId: salaryHistory.profileId,
            payType: salaryHistory.payType,
            amount: salaryHistory.amount,
            from: salaryHistory.effectiveFrom,
          })
          .from(salaryHistory)
          .where(inArray(salaryHistory.profileId, ids)),
        await db
          .select({
            profileId: otRateHistory.profileId,
            mode: otRateHistory.mode,
            rate: otRateHistory.rate,
            holidayRate: otRateHistory.holidayRate,
            from: otRateHistory.effectiveFrom,
          })
          .from(otRateHistory)
          .where(and(eq(otRateHistory.pharmacyId, pharmacyId), inArray(otRateHistory.profileId, ids))),
      ]
    : [[], [], []];
  const order = new Map(
    [...profileRows]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .map((p, index) => [p.id, index]),
  );

  return chosen.map((c) => {
    const id = c.profile?.id ?? null;
    return {
      key: c.key,
      // Rows without a profile still need a stable id for the coverage maths.
      profileId: id ?? c.key,
      profileIdOrNull: id,
      user: c.user,
      mainBranchId: c.mainBranchId,
      name: c.name,
      pharmacist: isPharmacist({ pharmacistLicense: c.license }),
      positions: (c.profile?.positions ?? []) as StaffPosition[],
      weeklyDayOff: c.profile?.weeklyDayOff ?? null,
      periods: periods.filter((p) => p.profileId === id).map(({ start, end }) => ({ start, end })),
      pay: pays.filter((p) => p.profileId === id).map(({ payType, amount, from }) => ({ payType, amount, from })),
      ot: ots
        .filter((o) => o.profileId === id)
        .map(({ mode, rate, holidayRate, from }) => ({ mode, rate, holidayRate, from })),
      order: (id ? order.get(id) : undefined) ?? profileRows.length,
    };
  });
}

/** Roster entries of a branch from `from` to `to` (both included). */
export async function branchRoster(db: DbOrTx, pharmacyId: string, branchId: string, from: string, to: string): Promise<RosterEntry[]> {
  return db
    .select()
    .from(rosterEntries)
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacyId),
        eq(rosterEntries.branchId, branchId),
        gte(rosterEntries.day, from),
        lte(rosterEntries.day, to),
      ),
    )
    .orderBy(asc(rosterEntries.day), asc(rosterEntries.startsAt));
}

export type BranchSetup = {
  weekly: Map<number, HoursRow>;
  dates: Map<string, HoursRow & { note: string | null }>;
  rules: (SlotRule & { id: string })[];
  templates: { id: string; name: string; startsAt: string; endsAt: string; breakMinutes: number }[];
};

/** A branch's opening hours, date exceptions from `from` to `to`, staffing rules and shift templates. */
export async function branchSetup(db: DbOrTx, pharmacyId: string, branchId: string, from: string, to: string): Promise<BranchSetup> {
  const weeklyRows = await db
    .select()
    .from(openingHours)
    .where(and(eq(openingHours.pharmacyId, pharmacyId), eq(openingHours.branchId, branchId)));
  const dateRows = await db
    .select()
    .from(openingHourDates)
    .where(
      and(
        eq(openingHourDates.pharmacyId, pharmacyId),
        eq(openingHourDates.branchId, branchId),
        gte(openingHourDates.day, from),
        lte(openingHourDates.day, to),
      ),
    );
  const ruleRows = await db
    .select()
    .from(staffingRules)
    .where(and(eq(staffingRules.pharmacyId, pharmacyId), eq(staffingRules.branchId, branchId)))
    .orderBy(asc(staffingRules.slotStart));
  const templateRows = await db
    .select()
    .from(shiftTemplates)
    .where(and(eq(shiftTemplates.pharmacyId, pharmacyId), eq(shiftTemplates.branchId, branchId)))
    .orderBy(asc(shiftTemplates.startsAt), asc(shiftTemplates.name));
  return {
    weekly: new Map(weeklyRows.map((r) => [r.weekday, { opensAt: r.opensAt, closesAt: r.closesAt }])),
    dates: new Map(dateRows.map((r) => [r.day, { opensAt: r.opensAt, closesAt: r.closesAt, note: r.note }])),
    rules: ruleRows.map((r) => ({
      id: r.id,
      weekdays: r.weekdays,
      slotStart: r.slotStart,
      slotEnd: r.slotEnd,
      minPeople: r.minPeople,
      maxPeople: r.maxPeople,
      pharmacists: r.pharmacists,
      assistants: r.assistants,
      cashiers: r.cashiers,
    })),
    templates: templateRows.map(({ id, name, startsAt, endsAt, breakMinutes }) => ({ id, name, startsAt, endsAt, breakMinutes })),
  };
}

/** The pharmacy's public holidays from `from` to `to`: day -> name. */
export async function holidaysBetween(db: DbOrTx, pharmacyId: string, from: string, to: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ day: publicHolidays.day, name: publicHolidays.name })
    .from(publicHolidays)
    .where(and(eq(publicHolidays.pharmacyId, pharmacyId), gte(publicHolidays.day, from), lte(publicHolidays.day, to)));
  return new Map(rows.map((r) => [r.day, r.name]));
}

/** A day off for pay: a public holiday or the person's usual weekly day off. */
export function isHolidayFor(day: string, weeklyDayOff: number | null, holidays: ReadonlyMap<string, string>): boolean {
  return holidays.has(day) || (weeklyDayOff !== null && weekdayOf(day) === weeklyDayOff);
}

/**
 * Minutes of overtime plus holiday work the person is rostered for in the
 * week of `day`, in every branch, with `change` applied (a shift being
 * added or edited; `replaceIds` are the ones it replaces).
 */
export async function weekCapMinutes(
  db: DbOrTx,
  input: {
    pharmacyId: string;
    profileId: string;
    day: string;
    weeklyDayOff: number | null;
    rules: Pick<PayrollRules, "normalHoursDay">;
    change: Pick<RosterEntry, "day" | "startsAt" | "endsAt" | "breakMinutes" | "kind"> | null;
    replaceIds?: readonly string[];
  },
): Promise<number> {
  const from = weekStartOf(input.day);
  const to = plusDays(from, 6);
  const rows = await db
    .select()
    .from(rosterEntries)
    .where(
      and(
        eq(rosterEntries.pharmacyId, input.pharmacyId),
        eq(rosterEntries.profileId, input.profileId),
        gte(rosterEntries.day, from),
        lte(rosterEntries.day, to),
        input.replaceIds?.length ? notInArray(rosterEntries.id, [...input.replaceIds]) : undefined,
      ),
    );
  const holidays = await holidaysBetween(db, input.pharmacyId, from, to);
  const shifts = input.change ? [...rows, input.change] : rows;
  const normalDay = Math.round(input.rules.normalHoursDay * 60);
  return shifts.reduce(
    (sum, s) => sum + capMinutes(classifyShift(s, normalDay, isHolidayFor(s.day, input.weeklyDayOff, holidays))),
    0,
  );
}
