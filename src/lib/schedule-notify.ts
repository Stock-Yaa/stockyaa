import { and, eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { notifications } from "@/db/schema";

/*
 * Notifications about wishes, leave, the month's schedule and changed shifts.
 * "schedule_request" goes to the managers of a branch and the admins;
 * "schedule_answer" to the one person who asked. See `describe` in the
 * notifications page for the texts.
 */

type Data = Record<string, string | number | null>;

/** Tells the branch's managers that someone asks for something. Asking again makes it unread again. */
export async function notifyManagers(
  db: DbOrTx,
  input: { pharmacyId: string; branchId: string; key: string; data: Data & { kind: "wishes" | "change" } },
): Promise<void> {
  const key = `schedule_request:${input.key}`;
  await dropNotification(db, input.pharmacyId, key);
  await db.insert(notifications).values({
    pharmacyId: input.pharmacyId,
    branchId: input.branchId,
    type: "schedule_request",
    key,
    data: input.data,
  });
}

/** The question was answered: nothing left for managers to do. */
export const managersDone = (db: DbOrTx, pharmacyId: string, key: string) =>
  dropNotification(db, pharmacyId, `schedule_request:${key}`);

/** Tells one person. Someone without a login (`userId` null) cannot be told. */
export async function notifyPerson(
  db: DbOrTx,
  input: {
    pharmacyId: string;
    branchId: string;
    userId: string | null;
    key: string;
    data: Data & { kind: "leave" | "change" | "approved" | "reminder" };
  },
): Promise<void> {
  if (!input.userId) return;
  const key = `schedule_answer:${input.key}:${input.userId}`;
  await dropNotification(db, input.pharmacyId, key);
  await db.insert(notifications).values({
    pharmacyId: input.pharmacyId,
    branchId: input.branchId,
    userId: input.userId,
    type: "schedule_answer",
    key,
    data: input.data,
  });
}

async function dropNotification(db: DbOrTx, pharmacyId: string, key: string): Promise<void> {
  await db.delete(notifications).where(and(eq(notifications.pharmacyId, pharmacyId), eq(notifications.key, key)));
}
