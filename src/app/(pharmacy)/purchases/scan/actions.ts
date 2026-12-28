"use server";

import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { products, supplierItems } from "@/db/schema";
import { requirePharmacy } from "@/lib/auth";
import { requiredId } from "@/lib/validation";

const lookupSchema = z.object({
  supplierId: requiredId,
  itemKeys: z.array(z.string().max(210)).max(500),
});

export type RememberedItem = { itemKey: string; unitKey: string; productId: string; factor: number };

/** The products these bill items were matched to on this supplier's earlier bills. */
export async function rememberedItems(input: {
  supplierId: string;
  itemKeys: string[];
}): Promise<RememberedItem[]> {
  const { pharmacy } = await requirePharmacy();
  const parsed = lookupSchema.safeParse(input);
  if (!parsed.success || parsed.data.itemKeys.length === 0) return [];
  const db = await getDb();
  return db
    .select({
      itemKey: supplierItems.itemKey,
      unitKey: supplierItems.unitKey,
      productId: supplierItems.productId,
      factor: supplierItems.factor,
    })
    .from(supplierItems)
    .innerJoin(products, and(eq(products.id, supplierItems.productId), eq(products.isActive, true)))
    .where(
      and(
        eq(supplierItems.pharmacyId, pharmacy.id),
        eq(supplierItems.supplierId, parsed.data.supplierId),
        inArray(supplierItems.itemKey, [...new Set(parsed.data.itemKeys)]),
      ),
    );
}
