import { and, count, eq, gt, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { batches, drugTmtProducts, products } from "@/db/schema";
import { isDrugClass } from "./legal-class-labels";

/*
 * Batch details (lot number, expiry, manufacturer) that the drug registers
 * need. Every drug batch must carry a lot number and an expiry date; a drug is
 * any product whose legal class is not non_drug (so unclassified products
 * count as drugs until someone classifies them).
 */

export type BatchDrugInfo = {
  /** True when the product is a drug, so lot and expiry are required. */
  isDrug: boolean;
  /** Manufacturer or importer to pre-fill: TMT first, then the product. */
  manufacturer: string | null;
};

/** Manufacturer to pre-fill: the TMT one when the product has a TPU, else the product's. */
export function pickManufacturer(tmt: string | null, product: string | null): string | null {
  return tmt?.trim() || product?.trim() || null;
}

/**
 * Drug status and default manufacturer for each of a pharmacy's products.
 * Products of another pharmacy are absent from the result.
 */
export async function batchDrugInfo(
  db: DbOrTx,
  pharmacyId: string,
  productIds: string[],
): Promise<Map<string, BatchDrugInfo>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: products.id,
      legalClass: products.legalClass,
      manufacturer: products.manufacturer,
      tmtManufacturer: drugTmtProducts.manufacturer,
    })
    .from(products)
    .leftJoin(drugTmtProducts, eq(drugTmtProducts.tpuId, products.tpuId))
    .where(and(eq(products.pharmacyId, pharmacyId), inArray(products.id, ids)));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        isDrug: isDrugClass(r.legalClass),
        manufacturer: pickManufacturer(r.tmtManufacturer, r.manufacturer),
      },
    ]),
  );
}

/**
 * Which of a line's batch details are missing. Lot and expiry are required for
 * drugs only. Returns the names of the missing fields.
 */
export function missingBatchDetails(
  isDrug: boolean,
  line: { batchNumber?: string | null; expiryDate?: string | null },
): ("batchNumber" | "expiryDate")[] {
  if (!isDrug) return [];
  const missing: ("batchNumber" | "expiryDate")[] = [];
  if (!line.batchNumber?.trim()) missing.push("batchNumber");
  if (!line.expiryDate) missing.push("expiryDate");
  return missing;
}

/**
 * SQL condition: a drug batch with stock on hand that has no lot number or no
 * expiry date. Join `products` on the batch's product to use it.
 */
export function incompleteBatch(): SQL {
  return and(
    gt(batches.quantity, 0),
    ne(products.legalClass, "non_drug"),
    eq(products.isActive, true),
    or(isNull(batches.batchNumber), eq(sql`trim(${batches.batchNumber})`, ""), isNull(batches.expiryDate)),
  )!;
}

/** Number of drug batches with stock and missing details, per branch id. */
export async function countIncompleteBatches(
  db: DbOrTx,
  pharmacyId: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({ branchId: batches.branchId, n: count() })
    .from(batches)
    .innerJoin(products, eq(products.id, batches.productId))
    .where(and(eq(batches.pharmacyId, pharmacyId), incompleteBatch()))
    .groupBy(batches.branchId);
  return new Map(rows.map((r) => [r.branchId, r.n]));
}
