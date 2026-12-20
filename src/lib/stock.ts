import { and, asc, eq, gt, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type { DbOrTx, Tx } from "@/db";
import { batches, stockMovements } from "@/db/schema";
import { inScope, listBranches, type BranchScope } from "./branches";
import { nextDocumentNumber } from "./numbering";

type MovementType = (typeof stockMovements.$inferInsert)["type"];

export class InsufficientStockError extends Error {
  constructor(
    public productId: string,
    public requested: number,
    public available: number,
  ) {
    super(`Insufficient stock for product ${productId}`);
    this.name = "InsufficientStockError";
  }
}

/** SQL condition: batch is not expired as of `today` (YYYY-MM-DD). */
export function notExpired(today: string) {
  return or(isNull(batches.expiryDate), gte(batches.expiryDate, today));
}

/**
 * Sellable stock per product: units in batches that have not expired, in one
 * branch or (branchId null) across all of them. Returns a Map of productId ->
 * quantity (products with no stock are absent).
 */
export async function getSellableStock(
  db: DbOrTx,
  scope: BranchScope,
  today: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      productId: batches.productId,
      qty: sql<number>`coalesce(sum(${batches.quantity}), 0)`.mapWith(Number),
    })
    .from(batches)
    .where(
      and(inScope(batches, scope), gt(batches.quantity, 0), notExpired(today)),
    )
    .groupBy(batches.productId);
  return new Map(rows.map((r) => [r.productId, r.qty]));
}

/**
 * Sellable units of these products (default: all) in each branch, keyed
 * productId then branchId. Quantities only: every role may see them.
 */
export async function stockPerBranch(
  db: DbOrTx,
  pharmacyId: string,
  today: string,
  productIds?: readonly string[],
): Promise<Map<string, Map<string, number>>> {
  if (productIds?.length === 0) return new Map();
  const rows = await db
    .select({
      productId: batches.productId,
      branchId: batches.branchId,
      qty: sql<number>`sum(${batches.quantity})`.mapWith(Number),
    })
    .from(batches)
    .where(
      and(
        eq(batches.pharmacyId, pharmacyId),
        productIds ? inArray(batches.productId, [...productIds]) : undefined,
        gt(batches.quantity, 0),
        notExpired(today),
      ),
    )
    .groupBy(batches.productId, batches.branchId);
  const result = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const branches = result.get(row.productId) ?? new Map<string, number>();
    branches.set(row.branchId, row.qty);
    result.set(row.productId, branches);
  }
  return result;
}

export type StockElsewhere = { branchId: string; name: string; quantity: number };

/**
 * Where else these products are in stock: the other active branches with
 * sellable units, most first. Products that no other branch has are absent.
 */
export async function stockElsewhere(
  db: DbOrTx,
  pharmacyId: string,
  branchId: string,
  today: string,
  productIds: readonly string[],
): Promise<Map<string, StockElsewhere[]>> {
  if (productIds.length === 0) return new Map();
  const others = (await listBranches(db, pharmacyId)).filter((b) => b.isActive && b.id !== branchId);
  if (others.length === 0) return new Map();
  const stock = await stockPerBranch(db, pharmacyId, today, productIds);
  const result = new Map<string, StockElsewhere[]>();
  for (const [productId, perBranch] of stock) {
    const list = others
      .map((b) => ({ branchId: b.id, name: b.name, quantity: perBranch.get(b.id) ?? 0 }))
      .filter((b) => b.quantity > 0)
      .sort((a, b) => b.quantity - a.quantity);
    if (list.length > 0) result.set(productId, list);
  }
  return result;
}

/**
 * Earliest expiry date (YYYY-MM-DD) among each product's sellable batches,
 * which is the batch FEFO sells from next. Products whose sellable batches
 * never expire are absent.
 */
export async function getNextExpiry(
  db: DbOrTx,
  scope: BranchScope,
  today: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      productId: batches.productId,
      // As text so every driver returns YYYY-MM-DD rather than a Date.
      expiry: sql<string>`min(${batches.expiryDate})::text`,
    })
    .from(batches)
    .where(
      and(inScope(batches, scope), gt(batches.quantity, 0), gte(batches.expiryDate, today)),
    )
    .groupBy(batches.productId);
  return new Map(rows.map((r) => [r.productId, r.expiry]));
}

/** Adds a new batch to a branch and records the matching stock movement. */
export async function addBatch(
  tx: Tx,
  input: {
    pharmacyId: string;
    branchId: string;
    productId: string;
    quantity: number;
    costPrice: number;
    batchNumber?: string | null;
    expiryDate?: string | null;
    manufacturer?: string | null;
    purchaseId?: string | null;
    type: MovementType;
    reason?: string | null;
    /** Sale, purchase or transfer the movement belongs to; defaults to `purchaseId`. */
    referenceId?: string | null;
    userId?: string | null;
  },
) {
  const [batch] = await tx
    .insert(batches)
    .values({
      pharmacyId: input.pharmacyId,
      branchId: input.branchId,
      productId: input.productId,
      quantity: input.quantity,
      costPrice: input.costPrice,
      batchNumber: input.batchNumber || null,
      expiryDate: input.expiryDate || null,
      manufacturer: input.manufacturer?.trim() || null,
      purchaseId: input.purchaseId ?? null,
    })
    .returning();
  await tx.insert(stockMovements).values({
    pharmacyId: input.pharmacyId,
    branchId: input.branchId,
    productId: input.productId,
    batchId: batch.id,
    type: input.type,
    quantity: input.quantity,
    reason: input.reason ?? null,
    referenceId: input.referenceId ?? input.purchaseId ?? null,
    userId: input.userId ?? null,
  });
  return batch;
}

/** What deductStockFefo took from one batch. */
export type TakenFromBatch = {
  batchId: string;
  quantity: number;
  costPrice: number;
  batchNumber: string | null;
  expiryDate: string | null;
  manufacturer: string | null;
  /** Units left in the batch after this deduction. */
  remaining: number;
};

/**
 * Removes `quantity` units of a product from a branch, taking from the
 * batches that expire first (FEFO) and skipping expired ones. Throws InsufficientStockError if
 * there is not enough sellable stock. Returns what was taken from each batch.
 */
export async function deductStockFefo(
  tx: Tx,
  input: {
    pharmacyId: string;
    branchId: string;
    productId: string;
    quantity: number;
    today: string;
    type: MovementType;
    referenceId?: string | null;
    userId?: string | null;
  },
): Promise<TakenFromBatch[]> {
  const available = await tx
    .select()
    .from(batches)
    .where(
      and(
        eq(batches.pharmacyId, input.pharmacyId),
        eq(batches.branchId, input.branchId),
        eq(batches.productId, input.productId),
        gt(batches.quantity, 0),
        notExpired(input.today),
      ),
    )
    // Earliest expiry first; batches without an expiry date go last.
    .orderBy(sql`${batches.expiryDate} asc nulls last`, asc(batches.createdAt))
    .for("update");

  const total = available.reduce((sum, b) => sum + b.quantity, 0);
  if (total < input.quantity) {
    throw new InsufficientStockError(input.productId, input.quantity, total);
  }

  const taken: TakenFromBatch[] = [];
  let remaining = input.quantity;
  for (const batch of available) {
    if (remaining <= 0) break;
    const take = Math.min(batch.quantity, remaining);
    remaining -= take;
    await tx
      .update(batches)
      .set({ quantity: batch.quantity - take })
      .where(eq(batches.id, batch.id));
    await tx.insert(stockMovements).values({
      pharmacyId: input.pharmacyId,
      branchId: input.branchId,
      productId: input.productId,
      batchId: batch.id,
      type: input.type,
      quantity: -take,
      referenceId: input.referenceId ?? null,
      userId: input.userId ?? null,
    });
    taken.push({
      batchId: batch.id,
      quantity: take,
      costPrice: batch.costPrice,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      manufacturer: batch.manufacturer,
      remaining: batch.quantity - take,
    });
  }
  return taken;
}

/**
 * Changes the quantity of one batch by `delta` (positive or negative) and
 * records a stock movement. Throws if the batch would go below zero or does
 * not belong to the branch.
 */
export async function changeBatchQuantity(
  tx: Tx,
  input: {
    pharmacyId: string;
    branchId: string;
    batchId: string;
    delta: number;
    type: MovementType;
    reason?: string | null;
    referenceId?: string | null;
    userId?: string | null;
  },
) {
  const [batch] = await tx
    .select()
    .from(batches)
    .where(
      and(
        eq(batches.id, input.batchId),
        eq(batches.pharmacyId, input.pharmacyId),
        eq(batches.branchId, input.branchId),
      ),
    )
    .for("update");
  if (!batch) throw new Error("Batch not found");
  const next = batch.quantity + input.delta;
  if (next < 0) {
    throw new InsufficientStockError(batch.productId, -input.delta, batch.quantity);
  }
  await tx.update(batches).set({ quantity: next }).where(eq(batches.id, batch.id));
  await tx.insert(stockMovements).values({
    pharmacyId: input.pharmacyId,
    branchId: input.branchId,
    productId: batch.productId,
    batchId: batch.id,
    type: input.type,
    quantity: input.delta,
    reason: input.reason ?? null,
    referenceId: input.referenceId ?? null,
    userId: input.userId ?? null,
  });
  return { ...batch, quantity: next };
}

/** Next invoice number for a sale of `branchId`, in the pharmacy's own format (see ./numbering). Call inside a transaction. */
export function nextInvoiceNumber(tx: Tx, pharmacyId: string, day: string, branchId: string): Promise<string> {
  return nextDocumentNumber(tx, pharmacyId, "sale", day, branchId);
}

/** Next purchase order reference for `branchId`, e.g. PO-000012. Call inside a transaction. */
export function nextPurchaseReference(tx: Tx, pharmacyId: string, day: string, branchId: string): Promise<string> {
  return nextDocumentNumber(tx, pharmacyId, "purchase", day, branchId);
}

/** Next stock transfer reference, numbered in the sending branch, e.g. TR-000004. Call inside a transaction. */
export function nextTransferReference(tx: Tx, pharmacyId: string, day: string, branchId: string): Promise<string> {
  return nextDocumentNumber(tx, pharmacyId, "transfer", day, branchId);
}
