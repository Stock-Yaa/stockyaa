import { and, asc, eq, inArray, isNull, notExists } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  batches,
  products,
  purchaseItems,
  purchases,
  registerEntries,
  suppliers,
  type LegalClass,
  type RegisterForm,
  type RegulatoryFlag,
} from "@/db/schema";
import { dayInTimezone } from "./dates";
import { isDrugClass } from "./legal-class-labels";
import { legalClassesOn } from "./legal-class";
import { registerProductName, saleRegisterForms } from "./register-rules";

/*
 * Writing the ข.ย. registers (Module 5, section 7). Every function here runs
 * inside the transaction of the purchase receipt, transfer or sale, so an
 * entry exists exactly when the stock change does. Entries are never edited or
 * deleted; a refund adds reversing entries.
 */

type NewEntry = typeof registerEntries.$inferInsert;

/** A received line: one ข.ย.9 entry when the product is a drug on `day`. */
export type ReceivedLine = {
  sourceId: string;
  productId: string;
  quantity: number;
  batchId: string;
  batchNumber: string | null;
  manufacturer: string | null;
};

/**
 * ข.ย.9 entries for the drug lines of a purchase received, or of a transfer
 * received (law: stock that arrives from another branch is recorded too).
 * Products whose class on `day` is non_drug are left out.
 */
export async function writeReceiptEntries(
  tx: DbOrTx,
  input: {
    pharmacyId: string;
    branchId: string;
    day: string;
    sourceType: "purchase_item" | "transfer_item";
    documentId: string;
    documentNo: string | null;
    counterpartyName: string | null;
    lines: ReceivedLine[];
  },
): Promise<number> {
  if (input.lines.length === 0) return 0;
  const ids = [...new Set(input.lines.map((line) => line.productId))];
  const classOf = await legalClassesOn(tx, input.pharmacyId, ids, input.day);
  const info = await productInfo(tx, input.pharmacyId, ids);
  const rows: NewEntry[] = input.lines.flatMap((line) => {
    const product = info.get(line.productId);
    if (!product || !isDrugClass(classOf.get(line.productId) ?? "unclassified")) return [];
    return [
      {
        pharmacyId: input.pharmacyId,
        branchId: input.branchId,
        form: "ky9" as const,
        entryDate: input.day,
        productId: line.productId,
        productName: registerProductName(product.name, product.strength),
        batchId: line.batchId,
        batchNumber: line.batchNumber,
        manufacturer: line.manufacturer,
        quantity: line.quantity,
        unit: product.unit,
        counterpartyName: input.counterpartyName,
        sourceType: input.sourceType,
        sourceId: line.sourceId,
        documentId: input.documentId,
        documentNo: input.documentNo,
      },
    ];
  });
  if (rows.length > 0) await tx.insert(registerEntries).values(rows);
  return rows.length;
}

/** A sold line (one per batch), with the class and flags copied onto the sale item. */
export type SoldLine = {
  saleItemId: string;
  productId: string;
  batchId: string;
  batchNumber: string | null;
  manufacturer: string | null;
  quantity: number;
  legalClass: LegalClass;
  flags: readonly RegulatoryFlag[];
  /** Units of the lot left in the branch after the sale. */
  balanceAfter: number;
};

export type PrescriptionDetails = {
  prescriberName: string;
  prescriberAddress: string;
  prescriberLicense: string | null;
  patientName: string;
  patientAge: string;
  patientAddress: string;
};

/** ข.ย.10, ข.ย.11 and ข.ย.12 entries of a sale. */
export async function writeSaleEntries(
  tx: DbOrTx,
  input: {
    pharmacyId: string;
    branchId: string;
    day: string;
    saleId: string;
    invoiceNumber: string;
    pharmacistId: string | null;
    buyerName: string | null;
    prescription: PrescriptionDetails | null;
    lines: SoldLine[];
  },
): Promise<number> {
  if (input.lines.length === 0) return 0;
  const info = await productInfo(tx, input.pharmacyId, [...new Set(input.lines.map((l) => l.productId))]);
  const rx = input.prescription;
  const rows: NewEntry[] = [];
  for (const line of input.lines) {
    const product = info.get(line.productId);
    if (!product) continue;
    const common = {
      pharmacyId: input.pharmacyId,
      branchId: input.branchId,
      entryDate: input.day,
      productId: line.productId,
      productName: registerProductName(product.name, product.strength),
      batchId: line.batchId,
      batchNumber: line.batchNumber,
      manufacturer: line.manufacturer,
      quantity: line.quantity,
      unit: product.unit,
      sourceType: "sale_item" as const,
      sourceId: line.saleItemId,
      documentId: input.saleId,
      documentNo: input.invoiceNumber,
      pharmacistId: input.pharmacistId,
    };
    for (const form of saleRegisterForms(line, rx !== null)) {
      rows.push(
        form === "ky12" && rx
          ? {
              ...common,
              form,
              counterpartyName: rx.patientName,
              counterpartyAddress: rx.patientAddress,
              patientAge: rx.patientAge,
              prescriberName: rx.prescriberName,
              prescriberAddress: rx.prescriberAddress,
              prescriberLicense: rx.prescriberLicense,
            }
          : { ...common, form, counterpartyName: input.buyerName, balanceAfter: line.balanceAfter },
      );
    }
  }
  if (rows.length > 0) await tx.insert(registerEntries).values(rows);
  return rows.length;
}

/**
 * Reverses every register entry of a refunded sale: a new entry with the
 * negative quantity, dated on the refund day, pointing at the original.
 * `balances` holds each batch's units after the stock went back.
 */
export async function writeRefundEntries(
  tx: DbOrTx,
  input: { pharmacyId: string; saleId: string; day: string; balances: Map<string, number> },
): Promise<number> {
  const originals = await tx
    .select()
    .from(registerEntries)
    .where(
      and(
        eq(registerEntries.pharmacyId, input.pharmacyId),
        eq(registerEntries.documentId, input.saleId),
        eq(registerEntries.sourceType, "sale_item"),
        isNull(registerEntries.reversesEntryId),
      ),
    );
  if (originals.length === 0) return 0;
  const rows: NewEntry[] = originals.map((entry) => ({
    pharmacyId: entry.pharmacyId,
    branchId: entry.branchId,
    form: entry.form,
    entryDate: input.day,
    productId: entry.productId,
    productName: entry.productName,
    batchId: entry.batchId,
    batchNumber: entry.batchNumber,
    manufacturer: entry.manufacturer,
    quantity: -entry.quantity,
    unit: entry.unit,
    balanceAfter:
      entry.form === "ky10" || entry.form === "ky11"
        ? (entry.batchId ? input.balances.get(entry.batchId) : undefined) ?? null
        : null,
    counterpartyName: entry.counterpartyName,
    counterpartyAddress: entry.counterpartyAddress,
    patientAge: entry.patientAge,
    prescriberName: entry.prescriberName,
    prescriberAddress: entry.prescriberAddress,
    prescriberLicense: entry.prescriberLicense,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    documentId: entry.documentId,
    documentNo: entry.documentNo,
    pharmacistId: entry.pharmacistId,
    reversesEntryId: entry.id,
  }));
  await tx.insert(registerEntries).values(rows);
  return rows.length;
}

async function productInfo(db: DbOrTx, pharmacyId: string, ids: string[]) {
  const rows = ids.length
    ? await db
        .select({ id: products.id, name: products.name, strength: products.strength, unit: products.unit })
        .from(products)
        .where(and(eq(products.pharmacyId, pharmacyId), inArray(products.id, ids)))
    : [];
  return new Map(rows.map((row) => [row.id, row]));
}

/** The forms in the order the page and the notification list them. */
export const FORMS_IN_ORDER: readonly RegisterForm[] = ["ky9", "ky10", "ky11", "ky12"];

/**
 * One-time backfill after deployment (Module 5, section 7.6): a ข.ย.9 entry
 * for every drug line of every purchase already received, dated on the day it
 * was received. Uses each product's current class (non_drug is left out), so
 * run it after the non-drug products are classified. Lines that already have
 * an entry are skipped, so it can be run again safely. No backfill for
 * ข.ย.10 / 11 / 12: those sales were made before products had a class.
 */
export async function backfillPurchaseEntries(
  db: DbOrTx,
  pharmacy: { id: string; timezone: string },
  options: { dryRun: boolean },
): Promise<{ lines: number; written: number; skippedNonDrug: number }> {
  const rows = await db
    .select({
      itemId: purchaseItems.id,
      productId: purchaseItems.productId,
      quantity: purchaseItems.quantity,
      batchNumber: purchaseItems.batchNumber,
      manufacturer: purchaseItems.manufacturer,
      purchaseId: purchases.id,
      branchId: purchases.branchId,
      reference: purchases.reference,
      supplierInvoice: purchases.supplierInvoice,
      receivedAt: purchases.receivedAt,
      createdAt: purchases.createdAt,
      supplier: suppliers.name,
      productName: products.name,
      strength: products.strength,
      unit: products.unit,
      legalClass: products.legalClass,
    })
    .from(purchaseItems)
    .innerJoin(purchases, eq(purchases.id, purchaseItems.purchaseId))
    .innerJoin(products, eq(products.id, purchaseItems.productId))
    .leftJoin(suppliers, eq(suppliers.id, purchases.supplierId))
    .where(
      and(
        eq(purchases.pharmacyId, pharmacy.id),
        eq(purchases.status, "received"),
        notExists(
          db
            .select({ id: registerEntries.id })
            .from(registerEntries)
            .where(and(eq(registerEntries.form, "ky9"), eq(registerEntries.sourceId, purchaseItems.id))),
        ),
      ),
    )
    .orderBy(asc(purchases.receivedAt), asc(purchaseItems.id));

  // The batch each line created: same purchase, product and lot.
  const purchaseIds = [...new Set(rows.map((r) => r.purchaseId))];
  const batchRows = purchaseIds.length
    ? await db
        .select({ id: batches.id, purchaseId: batches.purchaseId, productId: batches.productId, batchNumber: batches.batchNumber })
        .from(batches)
        .where(and(eq(batches.pharmacyId, pharmacy.id), inArray(batches.purchaseId, purchaseIds)))
    : [];
  const batchOf = (row: (typeof rows)[number]) =>
    batchRows.find(
      (b) => b.purchaseId === row.purchaseId && b.productId === row.productId && (b.batchNumber ?? null) === (row.batchNumber ?? null),
    ) ?? batchRows.find((b) => b.purchaseId === row.purchaseId && b.productId === row.productId);

  const entries: NewEntry[] = [];
  let skippedNonDrug = 0;
  for (const row of rows) {
    if (!isDrugClass(row.legalClass)) {
      skippedNonDrug++;
      continue;
    }
    entries.push({
      pharmacyId: pharmacy.id,
      branchId: row.branchId,
      form: "ky9",
      entryDate: dayInTimezone(row.receivedAt ?? row.createdAt, pharmacy.timezone),
      productId: row.productId,
      productName: registerProductName(row.productName, row.strength),
      batchId: batchOf(row)?.id ?? null,
      batchNumber: row.batchNumber,
      manufacturer: row.manufacturer,
      quantity: row.quantity,
      unit: row.unit,
      counterpartyName: row.supplier,
      sourceType: "purchase_item",
      sourceId: row.itemId,
      documentId: row.purchaseId,
      documentNo: row.supplierInvoice ?? row.reference,
    });
  }
  if (!options.dryRun) {
    for (let i = 0; i < entries.length; i += 500) {
      await db.insert(registerEntries).values(entries.slice(i, i + 500)).onConflictDoNothing();
    }
  }
  return { lines: rows.length, written: entries.length, skippedNonDrug };
}
