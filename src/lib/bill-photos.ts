import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import type { Db } from "@/db";
import { purchasePhotos } from "@/db/schema";
import { deleteFile, putFile, storageAvailable } from "./storage";

/*
 * Photos of suppliers' bills. Server-only. Each is stored when it is read,
 * before there is a purchase to keep it with; createPurchase then gives it one.
 */

const UNUSED_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * Stores a photo and returns its id, or null when it could not be kept: a
 * storage problem must not stop the reading.
 */
export async function keepBillPhoto(
  db: Db,
  pharmacyId: string,
  photo: { body: Uint8Array; type: string; extension: string },
): Promise<string | null> {
  if (!storageAvailable()) return null;
  const path = `${pharmacyId}/bills/${crypto.randomUUID()}.${photo.extension}`;
  try {
    // The row comes first, so a file never exists without something that leads to it.
    const [row] = await db
      .insert(purchasePhotos)
      .values({ pharmacyId, path })
      .returning({ id: purchasePhotos.id });
    await putFile(path, photo.body, photo.type);
    return row.id;
  } catch (error) {
    console.error("Could not keep the bill photo", error);
    return null;
  }
}

/** Removes some photos of bills that were read a week ago but never saved. */
export async function removeUnusedBillPhotos(db: Db, pharmacyId: string): Promise<void> {
  try {
    const unused = await db
      .select({ id: purchasePhotos.id, path: purchasePhotos.path })
      .from(purchasePhotos)
      .where(
        and(
          eq(purchasePhotos.pharmacyId, pharmacyId),
          isNull(purchasePhotos.purchaseId),
          lt(purchasePhotos.createdAt, new Date(Date.now() - UNUSED_DAYS * DAY_MS)),
        ),
      )
      .limit(20);
    if (unused.length === 0) return;
    for (const { path } of unused) {
      if (path.startsWith(`${pharmacyId}/bills/`)) await deleteFile(path);
    }
    await db.delete(purchasePhotos).where(
      and(
        eq(purchasePhotos.pharmacyId, pharmacyId),
        isNull(purchasePhotos.purchaseId),
        inArray(
          purchasePhotos.id,
          unused.map((photo) => photo.id),
        ),
      ),
    );
  } catch (error) {
    // Tried again with the next bill.
    console.error("Could not remove unused bill photos", error);
  }
}
