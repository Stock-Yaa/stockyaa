import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { staffProfiles, users, type Branch, type User } from "@/db/schema";
import { rosterStaff } from "@/lib/roster-data";
import { profileForUser, type PersonKey } from "@/lib/time-clock";

export type LeavePerson = { key: PersonKey; name: string; profileId: string | null; userId: string | null };

/**
 * The people whose leave `viewer` may see and record: admins everyone in
 * the pharmacy, managers the staff of their branch, staff only themselves.
 */
export async function leavePeople(
  db: DbOrTx,
  pharmacyId: string,
  viewer: Pick<User, "id" | "name" | "role">,
  branch: Pick<Branch, "id">,
): Promise<LeavePerson[]> {
  if (viewer.role === "staff") {
    const [profile] = await db
      .select({ id: staffProfiles.id })
      .from(staffProfiles)
      .where(and(eq(staffProfiles.pharmacyId, pharmacyId), eq(staffProfiles.userId, viewer.id)));
    return [{ key: `u:${viewer.id}`, name: viewer.name, profileId: profile?.id ?? null, userId: viewer.id }];
  }
  if (viewer.role === "manager") {
    const staff = await rosterStaff(db, pharmacyId, branch.id, []);
    return staff.map((s) => ({
      key: s.key,
      name: s.name,
      profileId: s.profileIdOrNull,
      userId: s.key.startsWith("u:") ? s.key.slice(2) : null,
    }));
  }
  const [userRows, loginless, profiles] = await Promise.all([
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.pharmacyId, pharmacyId), eq(users.isActive, true), ne(users.role, "superadmin")))
      .orderBy(asc(users.name)),
    db
      .select({ id: staffProfiles.id, name: staffProfiles.name })
      .from(staffProfiles)
      .where(and(eq(staffProfiles.pharmacyId, pharmacyId), isNull(staffProfiles.userId)))
      .orderBy(asc(staffProfiles.name)),
    db
      .select({ id: staffProfiles.id, userId: staffProfiles.userId })
      .from(staffProfiles)
      .where(eq(staffProfiles.pharmacyId, pharmacyId)),
  ]);
  const profileOfUser = new Map(profiles.filter((p) => p.userId).map((p) => [p.userId!, p.id]));
  return [
    ...userRows.map((u) => ({ key: `u:${u.id}` as PersonKey, name: u.name, profileId: profileOfUser.get(u.id) ?? null, userId: u.id })),
    ...loginless.map((p) => ({ key: `p:${p.id}` as PersonKey, name: p.name, profileId: p.id, userId: null })),
  ];
}

/** The profile of a person the viewer may manage (made for a user when needed), or null. */
export async function leaveProfileOf(
  db: DbOrTx,
  pharmacyId: string,
  people: readonly LeavePerson[],
  key: unknown,
): Promise<{ profileId: string; name: string } | null> {
  const person = people.find((p) => p.key === key);
  if (!person) return null;
  if (person.profileId) return { profileId: person.profileId, name: person.name };
  if (!person.userId) return null;
  return { profileId: await profileForUser(db, pharmacyId, { id: person.userId, name: person.name }), name: person.name };
}
