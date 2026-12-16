"use server";

import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { ROSTER_KINDS, branches, rosterEntries, staffProfiles, users, type RosterKind } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { isCalendarDay } from "@/lib/dates";
import { getPayrollRules } from "@/lib/payroll-rules";
import { DAY_MINUTES, clockSpan, plusDays } from "@/lib/roster";
import { weekCapMinutes } from "@/lib/roster-data";
import { employedOn, parsePersonKey, profileForUser } from "@/lib/time-clock";
import { formToObject, optionalId, optionalText } from "@/lib/validation";

const PAGE = "/staff/roster";

type T = Awaited<ReturnType<typeof getT>>;

const hoursText = (minutes: number) => String(Math.round((minutes / 60) * 10) / 10);

const shiftSchema = z.object({
  id: optionalId,
  person: z.string().min(1, "common.required"),
  day: z.string().refine(isCalendarDay, "common.invalidDate"),
  startsAt: z.string().min(1, "common.required"),
  endsAt: z.string().min(1, "common.required"),
  breakMinutes: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? 0 : Number(v)),
    z.number({ error: "common.invalidNumber" }).int("common.invalidNumber").min(0, "common.mustNotBeNegative").max(720, "roster.breakTooLong"),
  ),
  kind: z.enum(ROSTER_KINDS, { error: "common.invalidChoice" }),
  note: optionalText(300),
});

/** The staff profile behind a person key, if the person belongs to the pharmacy (made for a user when needed). */
async function profileOf(
  db: DbOrTx,
  pharmacyId: string,
  key: unknown,
): Promise<{ profileId: string; name: string; weeklyDayOff: number | null } | null> {
  const person = parsePersonKey(key);
  if (!person) return null;
  let profileId: string;
  if (person.kind === "user") {
    const [user] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.id, person.id), eq(users.pharmacyId, pharmacyId), eq(users.isActive, true)));
    if (!user) return null;
    profileId = await profileForUser(db, pharmacyId, user);
  } else {
    profileId = person.id;
  }
  const [profile] = await db
    .select({ id: staffProfiles.id, name: staffProfiles.name, userName: users.name, weeklyDayOff: staffProfiles.weeklyDayOff })
    .from(staffProfiles)
    .leftJoin(users, eq(users.id, staffProfiles.userId))
    .where(and(eq(staffProfiles.id, profileId), eq(staffProfiles.pharmacyId, pharmacyId)));
  return profile ? { profileId: profile.id, name: profile.userName ?? profile.name, weeklyDayOff: profile.weeklyDayOff } : null;
}

/** Minutes of a shift relative to midnight of `day` (its own day, or the day before or after). */
function spanOnDay(shift: { day: string; startsAt: string; endsAt: string }, day: string) {
  const span = clockSpan(shift.startsAt, shift.endsAt);
  if (!span) return null;
  const offset = shift.day === day ? 0 : shift.day < day ? -DAY_MINUTES : DAY_MINUTES;
  return { start: span.start + offset, end: span.end + offset };
}

/** Another shift of the person that overlaps this one, in any branch. */
async function overlapping(
  db: DbOrTx,
  pharmacyId: string,
  profileId: string,
  shift: { day: string; startsAt: string; endsAt: string },
  exceptId: string | null,
): Promise<{ branchName: string } | null> {
  const rows = await db
    .select({
      day: rosterEntries.day,
      startsAt: rosterEntries.startsAt,
      endsAt: rosterEntries.endsAt,
      branchName: branches.name,
    })
    .from(rosterEntries)
    .innerJoin(branches, eq(branches.id, rosterEntries.branchId))
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacyId),
        eq(rosterEntries.profileId, profileId),
        gte(rosterEntries.day, plusDays(shift.day, -1)),
        lte(rosterEntries.day, plusDays(shift.day, 1)),
        exceptId ? ne(rosterEntries.id, exceptId) : undefined,
      ),
    );
  const mine = spanOnDay(shift, shift.day)!;
  for (const row of rows) {
    const other = spanOnDay(row, shift.day);
    if (other && other.start < mine.end && other.end > mine.start) return { branchName: row.branchName };
  }
  return null;
}

/** A manager or admin adds a shift to the branch's roster, or changes one. */
export async function saveShift(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("roster.managersOnly") };
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = shiftSchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)) };
  }
  const input = parsed.data;
  const span = clockSpan(input.startsAt, input.endsAt);
  if (!span) return { ok: false, fieldErrors: { startsAt: t("roster.invalidTime") } };
  if (input.breakMinutes >= span.end - span.start) return { ok: false, fieldErrors: { breakMinutes: t("roster.breakTooLong") } };

  const db = await getDb();
  const person = await profileOf(db, pharmacy.id, input.person);
  if (!person) return { ok: false, fieldErrors: { person: t("common.notFound") } };
  return saveChecked(db, t, {
    pharmacyId: pharmacy.id,
    branchId: branch.id,
    userId: user.id,
    id: input.id,
    person,
    shift: {
      day: input.day,
      startsAt: input.startsAt.trim(),
      endsAt: input.endsAt.trim(),
      breakMinutes: input.breakMinutes,
      kind: input.kind,
      note: input.note,
    },
  });
}

async function saveChecked(
  db: Awaited<ReturnType<typeof getDb>>,
  t: T,
  input: {
    pharmacyId: string;
    branchId: string;
    userId: string;
    id: string | null;
    person: { profileId: string; name: string; weeklyDayOff: number | null };
    shift: { day: string; startsAt: string; endsAt: string; breakMinutes: number; kind: RosterKind; note: string | null };
  },
): Promise<ActionState> {
  const { person, shift } = input;
  if (!(await employedOn(db, person.profileId, shift.day))) {
    return { ok: false, fieldErrors: { day: t("roster.notEmployed", { name: person.name }) } };
  }
  const clash = await overlapping(db, input.pharmacyId, person.profileId, shift, input.id);
  if (clash) return { ok: false, fieldErrors: { startsAt: t("roster.overlaps", { name: person.name, branch: clash.branchName }) } };

  // The legal cap on overtime plus holiday work in a week: blocked, not warned.
  const rules = await getPayrollRules(db, input.pharmacyId);
  const minutes = await weekCapMinutes(db, {
    pharmacyId: input.pharmacyId,
    profileId: person.profileId,
    day: shift.day,
    weeklyDayOff: person.weeklyDayOff,
    rules,
    change: shift,
    replaceId: input.id,
  });
  if (minutes > rules.otCapWeek * 60) {
    return {
      ok: false,
      message: t("roster.otCapBlocked", { name: person.name, hours: hoursText(minutes), cap: hoursText(rules.otCapWeek * 60) }),
    };
  }

  const values = { ...shift, profileId: person.profileId };
  if (input.id) {
    const updated = await db
      .update(rosterEntries)
      .set(values)
      .where(and(eq(rosterEntries.id, input.id), eq(rosterEntries.pharmacyId, input.pharmacyId), eq(rosterEntries.branchId, input.branchId)))
      .returning({ id: rosterEntries.id });
    if (updated.length === 0) return { ok: false, message: t("common.notFound") };
  } else {
    await db.insert(rosterEntries).values({ ...values, pharmacyId: input.pharmacyId, branchId: input.branchId, createdBy: input.userId });
  }
  revalidatePath(PAGE);
  return { ok: true, message: t("roster.shiftSaved") };
}

/** Removes a shift of the branch's roster. */
export async function deleteShift(id: string, branchId: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("roster.managersOnly") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!optionalId.safeParse(id).success || !id) return { ok: false, message: t("common.notFound") };
  const db = await getDb();
  const deleted = await db
    .delete(rosterEntries)
    .where(and(eq(rosterEntries.id, id), eq(rosterEntries.pharmacyId, pharmacy.id), eq(rosterEntries.branchId, branch.id)))
    .returning({ id: rosterEntries.id });
  if (deleted.length === 0) return { ok: false, message: t("common.notFound") };
  revalidatePath(PAGE);
  return { ok: true, message: t("roster.shiftDeleted") };
}

/**
 * Copies last week's shifts of the branch into the week starting `weekStart`
 * (a Monday). A person who already has a shift that day keeps it; shifts of
 * someone not employed then, or over the weekly overtime cap, are left out.
 */
export async function copyLastWeek(weekStart: string, branchId: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (user.role === "staff") return { ok: false, message: t("roster.managersOnly") };
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!isCalendarDay(weekStart)) return { ok: false, message: t("common.invalidDate") };

  const db = await getDb();
  const from = plusDays(weekStart, -7);
  const source = await db
    .select()
    .from(rosterEntries)
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacy.id),
        eq(rosterEntries.branchId, branch.id),
        gte(rosterEntries.day, from),
        lte(rosterEntries.day, plusDays(from, 6)),
      ),
    );
  if (source.length === 0) return { ok: false, message: t("roster.nothingToCopy") };

  const profileIds = [...new Set(source.map((s) => s.profileId))];
  const existing = await db
    .select({ profileId: rosterEntries.profileId, day: rosterEntries.day })
    .from(rosterEntries)
    .where(
      and(
        eq(rosterEntries.pharmacyId, pharmacy.id),
        inArray(rosterEntries.profileId, profileIds),
        gte(rosterEntries.day, weekStart),
        lte(rosterEntries.day, plusDays(weekStart, 6)),
      ),
    );
  const taken = new Set(existing.map((e) => `${e.profileId}:${e.day}`));
  const profiles = await db
    .select({ id: staffProfiles.id, weeklyDayOff: staffProfiles.weeklyDayOff })
    .from(staffProfiles)
    .where(and(eq(staffProfiles.pharmacyId, pharmacy.id), inArray(staffProfiles.id, profileIds)));
  const dayOffOf = new Map(profiles.map((p) => [p.id, p.weeklyDayOff]));
  const rules = await getPayrollRules(db, pharmacy.id);

  let copied = 0;
  let skipped = 0;
  for (const entry of source) {
    const day = plusDays(entry.day, 7);
    const shift = { day, startsAt: entry.startsAt, endsAt: entry.endsAt, breakMinutes: entry.breakMinutes, kind: entry.kind };
    const ok =
      !taken.has(`${entry.profileId}:${day}`) &&
      (await employedOn(db, entry.profileId, day)) &&
      (await weekCapMinutes(db, {
        pharmacyId: pharmacy.id,
        profileId: entry.profileId,
        day,
        weeklyDayOff: dayOffOf.get(entry.profileId) ?? null,
        rules,
        change: shift,
      })) <= rules.otCapWeek * 60;
    if (!ok) {
      skipped += 1;
      continue;
    }
    await db.insert(rosterEntries).values({
      ...shift,
      pharmacyId: pharmacy.id,
      branchId: branch.id,
      profileId: entry.profileId,
      note: entry.note,
      createdBy: user.id,
    });
    // `taken` stays as it was before the copy: a day with two shifts last week gets both.
    copied += 1;
  }
  revalidatePath(PAGE);
  return {
    ok: true,
    message: skipped > 0 ? t("roster.copiedSkipped", { count: copied, skipped }) : t("roster.copied", { count: copied }),
  };
}
