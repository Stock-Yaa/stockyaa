"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { products, shelfTagPrints } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { round2 } from "@/lib/utils";
import { requiredId } from "@/lib/validation";

/** The products printed, each with the price on its tag. */
const tagsSchema = z
  .array(z.object({ id: requiredId, price: z.number().positive().max(999_999_999) }))
  .min(1)
  .max(20_000);

export type TagsResult = { ok: boolean; message?: string; /** The page shows old data: reload it. */ stale?: boolean };

/**
 * Just before printing: the prices and the date on the tags are still right.
 * A page left open while prices change must not print the old ones.
 */
export async function checkTags(branchId: string, date: string, items: unknown): Promise<TagsResult> {
  const { pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = tagsSchema.safeParse(items);
  if (!parsed.success) return { ok: false, message: t("common.notFound") };

  const db = await getDb();
  const rows = await db
    .select({ id: products.id, price: products.salePrice })
    .from(products)
    .where(and(eq(products.pharmacyId, pharmacy.id), eq(products.isActive, true)));
  const prices = new Map(rows.map((r) => [r.id, r.price]));
  const fresh =
    date === todayInTimezone(pharmacy.timezone) && parsed.data.every((item) => prices.get(item.id) === item.price);
  return fresh ? { ok: true } : { ok: false, stale: true, message: t("shelfTags.changedWhileOpen") };
}

/**
 * Records the tags a person says came out of the printer, for the current
 * branch. The price kept is the one on the tag, not today's: if it has changed
 * in the meantime, the product stays on the "price changed" list.
 */
export async function markTagsPrinted(branchId: string, items: unknown): Promise<TagsResult> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  const parsed = tagsSchema.safeParse(items);
  if (!parsed.success) return { ok: false, message: t("common.notFound") };
  const printed = new Map(parsed.data.map((item) => [item.id, round2(item.price)]));
  const ids = [...printed.keys()];

  const db = await getDb();
  const count = await db.transaction(async (tx) => {
    let marked = 0;
    for (let i = 0; i < ids.length; i += 500) {
      // Only this pharmacy's products; a product deleted since is skipped.
      const own = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.pharmacyId, pharmacy.id), inArray(products.id, ids.slice(i, i + 500))));
      if (own.length === 0) continue;
      await tx
        .insert(shelfTagPrints)
        .values(
          own.map(({ id }) => ({
            pharmacyId: pharmacy.id,
            branchId: branch.id,
            productId: id,
            price: printed.get(id)!,
            printedBy: user.id,
          })),
        )
        .onConflictDoUpdate({
          target: [shelfTagPrints.branchId, shelfTagPrints.productId],
          set: { price: sql`excluded.price`, printedAt: sql`now()`, printedBy: user.id },
        });
      marked += own.length;
    }
    return marked;
  });

  revalidatePath("/products");
  revalidatePath("/products/tags");
  return { ok: true, message: t("shelfTags.marked", { count }) };
}
