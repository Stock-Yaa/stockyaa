"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import {
  products,
  purchaseItems,
  purchases,
  suppliers,
  type PurchaseItem,
} from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { branchScope, inScope } from "@/lib/branches";
import { batchDrugInfo, missingBatchDetails } from "@/lib/batch-details";
import { writeReceiptEntries, type ReceivedLine } from "@/lib/registers";
import { addBatch, nextPurchaseReference } from "@/lib/stock";
import { round2 } from "@/lib/utils";
import {
  checkbox,
  formToObject,
  nonNegativeNumber,
  optionalDate,
  optionalId,
  optionalText,
  positiveInt,
  requiredId,
} from "@/lib/validation";

const MAX_ITEMS = 200;
const MAX_QUANTITY = 1_000_000;
// Largest value a numeric(12, 2) money column can hold.
const MAX_MONEY = 9_999_999_999.99;

const batchNumberField = optionalText(100);
const manufacturerField = optionalText(200);

const itemSchema = z.object({
  productId: requiredId,
  quantity: positiveInt.refine((value) => value <= MAX_QUANTITY, "common.invalidNumber"),
  costPrice: nonNegativeNumber.refine((value) => value <= MAX_MONEY, "common.invalidNumber"),
  batchNumber: batchNumberField,
  expiryDate: optionalDate,
  manufacturer: manufacturerField,
});

/** The line items arrive as a JSON string in a hidden field. */
function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

const purchaseSchema = z.object({
  supplierId: optionalId,
  supplierInvoice: optionalText(100),
  notes: optionalText(),
  receiveNow: checkbox,
  items: z.preprocess(
    parseJson,
    z
      .array(itemSchema, { error: "purchases.itemsRequired" })
      .min(1, "purchases.itemsRequired")
      .max(MAX_ITEMS, "common.tooLong"),
  ),
});

const receiveLineSchema = z.object({
  batchNumber: batchNumberField,
  expiryDate: optionalDate,
  manufacturer: manufacturerField,
});

const MISSING_KEY = {
  batchNumber: "purchases.batchRequired",
  expiryDate: "purchases.expiryRequired",
} as const;

/**
 * Creates a purchase for the current branch with its line items and opens its
 * detail page. With `receiveNow` the items are also added to that branch's
 * stock in the same transaction.
 */
export async function createPurchase(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };

  const parsed = purchaseSchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)),
    };
  }
  const { supplierId, supplierInvoice, notes, receiveNow } = parsed.data;
  const items = parsed.data.items.map((item) => ({
    ...item,
    costPrice: round2(item.costPrice),
  }));
  const total = round2(items.reduce((sum, item) => sum + item.quantity * item.costPrice, 0));
  if (total > MAX_MONEY) return { ok: false, message: t("purchases.totalTooLarge") };

  const db = await getDb();

  let supplierName: string | null = null;
  if (supplierId) {
    const [supplier] = await db
      .select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(and(eq(suppliers.id, supplierId), eq(suppliers.pharmacyId, pharmacy.id)))
      .limit(1);
    if (!supplier) {
      return { ok: false, fieldErrors: { supplierId: t("purchases.invalidSupplier") } };
    }
    supplierName = supplier.name;
  }

  // Every product must be an active product of this pharmacy.
  const available = await db
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.pharmacyId, pharmacy.id),
        eq(products.isActive, true),
        inArray(products.id, [...new Set(items.map((item) => item.productId))]),
      ),
    );
  const availableIds = new Set(available.map((product) => product.id));
  const drugInfo = await batchDrugInfo(db, pharmacy.id, [...availableIds]);
  const fieldErrors: Record<string, string> = {};
  items.forEach((item, index) => {
    if (!availableIds.has(item.productId)) {
      fieldErrors[`items.${index}.productId`] = t("purchases.invalidProduct");
      return;
    }
    // Drugs need a lot number and an expiry date once they go into stock.
    if (!receiveNow) return;
    for (const name of missingBatchDetails(drugInfo.get(item.productId)?.isDrug ?? true, item)) {
      fieldErrors[`items.${index}.${name}`] = t(MISSING_KEY[name]);
    }
  });
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  // A blank manufacturer falls back to the product's (TMT first).
  for (const item of items) {
    item.manufacturer ??= drugInfo.get(item.productId)?.manufacturer ?? null;
  }

  const purchaseId = await db.transaction(async (tx) => {
    const reference = await nextPurchaseReference(tx, pharmacy.id, todayInTimezone(pharmacy.timezone), branch.id);
    const [purchase] = await tx
      .insert(purchases)
      .values({
        pharmacyId: pharmacy.id,
        branchId: branch.id,
        reference,
        supplierId,
        supplierInvoice,
        notes,
        status: receiveNow ? "received" : "ordered",
        total,
        receivedAt: receiveNow ? new Date() : null,
        userId: user.id,
      })
      .returning({ id: purchases.id });
    // RETURNING keeps the order of the rows inserted.
    const inserted = await tx
      .insert(purchaseItems)
      .values(items.map((item) => ({ ...item, purchaseId: purchase.id })))
      .returning({ id: purchaseItems.id });
    if (receiveNow) {
      const received: ReceivedLine[] = [];
      for (const [index, item] of items.entries()) {
        const batch = await addBatch(tx, {
          ...item,
          pharmacyId: pharmacy.id,
          branchId: branch.id,
          purchaseId: purchase.id,
          type: "purchase",
          userId: user.id,
        });
        received.push({ ...item, sourceId: inserted[index].id, batchId: batch.id });
      }
      // ข.ย.9: one entry per drug line.
      await writeReceiptEntries(tx, {
        pharmacyId: pharmacy.id,
        branchId: branch.id,
        day: todayInTimezone(pharmacy.timezone),
        sourceType: "purchase_item",
        documentId: purchase.id,
        documentNo: supplierInvoice ?? reference,
        counterpartyName: supplierName,
        lines: received,
      });
    }
    return purchase.id;
  });

  revalidatePath("/purchases");
  redirect(`/purchases/${purchaseId}`);
}

/**
 * Receives an ordered purchase of the current branch: saves the final batch
 * number and expiry date of every line, adds a batch per line to the
 * purchase's branch and marks the purchase as received, all in one
 * transaction. The form sends `batchNumber.<itemId>` and
 * `expiryDate.<itemId>` for each line.
 */
export async function receivePurchase(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) return { ok: false, message: t("branches.changedElsewhere") };

  const purchaseId = requiredId.safeParse(formData.get("purchaseId"));
  if (!purchaseId.success) return { ok: false, message: t("common.notFound") };

  const db = await getDb();
  const result = await db.transaction(async (tx): Promise<NonNullable<ActionState>> => {
    // Lock the purchase so two receives cannot both see it as "ordered".
    // Another branch's purchase is not found.
    const [purchase] = await tx
      .select({
        id: purchases.id,
        status: purchases.status,
        branchId: purchases.branchId,
        reference: purchases.reference,
        supplierInvoice: purchases.supplierInvoice,
        supplierId: purchases.supplierId,
      })
      .from(purchases)
      .where(and(eq(purchases.id, purchaseId.data), inScope(purchases, branchScope(branch))))
      .for("update");
    if (!purchase) return { ok: false, message: t("common.notFound") };
    if (purchase.status !== "ordered") return { ok: false, message: t("purchases.notOrdered") };

    const items = await tx
      .select()
      .from(purchaseItems)
      .where(eq(purchaseItems.purchaseId, purchase.id));
    const drugInfo = await batchDrugInfo(
      tx,
      pharmacy.id,
      items.map((item) => item.productId),
    );

    // Validate every line before anything is written.
    const fieldErrors: Record<string, string> = {};
    const lines: (z.infer<typeof receiveLineSchema> & { item: PurchaseItem })[] = [];
    for (const item of items) {
      // A field missing from the form keeps what was entered on the order.
      const field = (name: "batchNumber" | "expiryDate" | "manufacturer") =>
        formData.has(`${name}.${item.id}`) ? formData.get(`${name}.${item.id}`) : item[name];
      const parsed = receiveLineSchema.safeParse({
        batchNumber: field("batchNumber"),
        expiryDate: field("expiryDate"),
        manufacturer: field("manufacturer"),
      });
      if (parsed.success) {
        // Drugs need a lot number and an expiry date once they go into stock.
        const info = drugInfo.get(item.productId);
        const missing = missingBatchDetails(info?.isDrug ?? true, parsed.data);
        for (const name of missing) fieldErrors[`${name}.${item.id}`] = t(MISSING_KEY[name]);
        if (missing.length === 0) {
          lines.push({
            item,
            ...parsed.data,
            manufacturer: parsed.data.manufacturer ?? info?.manufacturer ?? null,
          });
        }
        continue;
      }
      const errors = fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey));
      for (const [name, message] of Object.entries(errors)) {
        fieldErrors[`${name}.${item.id}`] = message;
      }
    }
    if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

    const received: ReceivedLine[] = [];
    for (const { item, batchNumber, expiryDate, manufacturer } of lines) {
      await tx
        .update(purchaseItems)
        .set({ batchNumber, expiryDate, manufacturer })
        .where(eq(purchaseItems.id, item.id));
      const batch = await addBatch(tx, {
        pharmacyId: pharmacy.id,
        branchId: purchase.branchId,
        productId: item.productId,
        quantity: item.quantity,
        costPrice: item.costPrice,
        batchNumber,
        expiryDate,
        manufacturer,
        purchaseId: purchase.id,
        type: "purchase",
        userId: user.id,
      });
      received.push({
        sourceId: item.id,
        productId: item.productId,
        quantity: item.quantity,
        batchId: batch.id,
        batchNumber,
        manufacturer,
      });
    }
    // ข.ย.9: one entry per drug line.
    const [supplier] = purchase.supplierId
      ? await tx
          .select({ name: suppliers.name })
          .from(suppliers)
          .where(and(eq(suppliers.id, purchase.supplierId), eq(suppliers.pharmacyId, pharmacy.id)))
      : [];
    await writeReceiptEntries(tx, {
      pharmacyId: pharmacy.id,
      branchId: purchase.branchId,
      day: todayInTimezone(pharmacy.timezone),
      sourceType: "purchase_item",
      documentId: purchase.id,
      documentNo: purchase.supplierInvoice ?? purchase.reference,
      counterpartyName: supplier?.name ?? null,
      lines: received,
    });
    await tx
      .update(purchases)
      .set({ status: "received", receivedAt: new Date() })
      .where(eq(purchases.id, purchase.id));
    return { ok: true, message: t("purchases.received") };
  });

  if (result.ok) {
    revalidatePath("/purchases");
    revalidatePath(`/purchases/${purchaseId.data}`);
  }
  return result;
}

/**
 * Cancels a purchase of the current branch that has not been received yet.
 * `branchId` is the branch the page was rendered for.
 */
export async function cancelPurchase(id: string, branchId: string): Promise<ActionState> {
  const { branch } = await requirePharmacy();
  const t = await getT();
  if (branchId !== branch.id) return { ok: false, message: t("branches.changedElsewhere") };
  if (!requiredId.safeParse(id).success) {
    return { ok: false, message: t("common.notFound") };
  }
  const db = await getDb();
  // The status condition makes this a no-op once the purchase was received.
  const cancelled = await db
    .update(purchases)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(purchases.id, id),
        inScope(purchases, branchScope(branch)),
        eq(purchases.status, "ordered"),
      ),
    )
    .returning({ id: purchases.id });
  if (cancelled.length === 0) return { ok: false, message: t("purchases.notOrdered") };

  revalidatePath("/purchases");
  revalidatePath(`/purchases/${id}`);
  return { ok: true, message: t("purchases.cancelled") };
}
