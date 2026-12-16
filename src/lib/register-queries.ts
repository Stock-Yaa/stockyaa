import { aliasedTable, and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  batches,
  branches,
  products,
  purchases,
  registerEntries,
  registerPrintMarks,
  stockMovements,
  stockTransfers,
  suppliers,
  users,
  type RegisterForm,
  type User,
} from "@/db/schema";
import { canSwitchBranch } from "./active-branch";
import { isPharmacist } from "./pharmacist-duty";
import { OPENING_SOURCE, registerProductName, transferSource } from "./register-rules";

/*
 * Reading the ข.ย. registers for the registers page, its print and its Excel
 * export. Always one branch: every register belongs to one licence.
 */

export const REGISTER_STATUSES = ["all", "checked", "unchecked"] as const;
export type RegisterStatus = (typeof REGISTER_STATUSES)[number];

/**
 * Who may open the registers: admins (every branch), managers (their own)
 * and any pharmacist (the branch they work in).
 */
export function canOpenRegisters(user: Pick<User, "role" | "pharmacistLicense">): boolean {
  return user.role === "admin" || user.role === "manager" || isPharmacist(user);
}

/** Admins may pick another branch's registers; everyone else sees their branch. */
export function canPickRegisterBranch(user: Pick<User, "role">): boolean {
  return canSwitchBranch(user);
}

export type RegisterFilter = {
  pharmacyId: string;
  branchId: string;
  form: RegisterForm;
  from: string;
  to: string;
  q?: string | null;
  status?: RegisterStatus;
};

/** A sheet of ข.ย.10 / 11: one product and one lot (batch). */
export type SheetKey = { productId: string; batchId: string | null };

export const sheetParam = (key: SheetKey) => `${key.productId}~${key.batchId ?? "none"}`;
export function parseSheetParam(value: string | undefined): SheetKey | null {
  const [productId, batchId] = (value ?? "").split("~");
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!productId || !uuid.test(productId)) return null;
  if (batchId === "none") return { productId, batchId: null };
  return batchId && uuid.test(batchId) ? { productId, batchId } : null;
}

function filterWhere(filter: RegisterFilter, sheet?: SheetKey | null): SQL {
  const conditions: (SQL | undefined)[] = [
    eq(registerEntries.pharmacyId, filter.pharmacyId),
    eq(registerEntries.branchId, filter.branchId),
    eq(registerEntries.form, filter.form),
    gte(registerEntries.entryDate, filter.from),
    lte(registerEntries.entryDate, filter.to),
  ];
  const q = filter.q?.trim();
  if (q) conditions.push(ilike(registerEntries.productName, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
  if (filter.status === "checked") conditions.push(isNotNull(registerEntries.signedAt));
  if (filter.status === "unchecked") conditions.push(isNull(registerEntries.signedAt));
  if (sheet) {
    conditions.push(eq(registerEntries.productId, sheet.productId));
    conditions.push(sheet.batchId ? eq(registerEntries.batchId, sheet.batchId) : isNull(registerEntries.batchId));
  }
  return and(...conditions)!;
}

const signer = aliasedTable(users, "signer");
const pharmacist = aliasedTable(users, "pharmacist");

export type RegisterRow = Awaited<ReturnType<typeof registerEntryRows>>[number];

/** Entries of a register (of one sheet for ข.ย.10 / 11), oldest first. */
export async function registerEntryRows(db: DbOrTx, filter: RegisterFilter, sheet?: SheetKey | null) {
  return db
    .select({
      id: registerEntries.id,
      entryDate: registerEntries.entryDate,
      productId: registerEntries.productId,
      productName: registerEntries.productName,
      batchId: registerEntries.batchId,
      batchNumber: registerEntries.batchNumber,
      manufacturer: registerEntries.manufacturer,
      quantity: registerEntries.quantity,
      unit: registerEntries.unit,
      balanceAfter: registerEntries.balanceAfter,
      counterpartyName: registerEntries.counterpartyName,
      counterpartyAddress: registerEntries.counterpartyAddress,
      patientAge: registerEntries.patientAge,
      prescriberName: registerEntries.prescriberName,
      prescriberAddress: registerEntries.prescriberAddress,
      prescriberLicense: registerEntries.prescriberLicense,
      sourceType: registerEntries.sourceType,
      documentId: registerEntries.documentId,
      documentNo: registerEntries.documentNo,
      reversesEntryId: registerEntries.reversesEntryId,
      signedAt: registerEntries.signedAt,
      signedBy: signer.name,
      pharmacistId: registerEntries.pharmacistId,
      pharmacistName: pharmacist.name,
      pharmacistLicense: pharmacist.pharmacistLicense,
    })
    .from(registerEntries)
    .leftJoin(signer, eq(signer.id, registerEntries.signedBy))
    .leftJoin(pharmacist, eq(pharmacist.id, registerEntries.pharmacistId))
    .where(filterWhere(filter, sheet))
    .orderBy(asc(registerEntries.entryDate), asc(registerEntries.createdAt), asc(registerEntries.id));
}

export type RegisterSheet = {
  productId: string;
  batchId: string | null;
  productName: string;
  batchNumber: string | null;
  entries: number;
  unchecked: number;
  /** Units sold in the period, net of refunds. */
  sold: number;
  unit: string;
  lastDate: string;
};

/** The sheets (product + lot) of ข.ย.10 or ข.ย.11 with entries in the period. */
export async function registerSheets(db: DbOrTx, filter: RegisterFilter): Promise<RegisterSheet[]> {
  const rows = await db
    .select({
      productId: registerEntries.productId,
      batchId: registerEntries.batchId,
      productName: sql<string>`max(${registerEntries.productName})`,
      batchNumber: sql<string | null>`max(${registerEntries.batchNumber})`,
      unit: sql<string>`max(${registerEntries.unit})`,
      entries: sql<number>`count(*)`.mapWith(Number),
      unchecked: sql<number>`count(*) filter (where ${registerEntries.signedAt} is null)`.mapWith(Number),
      sold: sql<number>`coalesce(sum(${registerEntries.quantity}), 0)`.mapWith(Number),
      lastDate: sql<string>`max(${registerEntries.entryDate})::text`,
    })
    .from(registerEntries)
    .where(and(filterWhere(filter), isNotNull(registerEntries.productId)))
    .groupBy(registerEntries.productId, registerEntries.batchId)
    .orderBy(sql`max(${registerEntries.productName})`, sql`max(${registerEntries.batchNumber})`);
  return rows.map((row) => ({ ...row, productId: row.productId! }));
}

/** Header of a ข.ย.10 / 11 sheet, from the lot and how it arrived. */
export type SheetHeader = {
  productName: string;
  manufacturer: string | null;
  batchNumber: string | null;
  packSize: string | null;
  /** Supplier, "รับโอนจากสาขา …" or "ยอดยกมา". */
  source: string;
  quantityReceived: number | null;
  unit: string;
  dateReceived: string | null;
};

/** Sheet headers, keyed by sheetParam. Lots without a batch any more use the entry's copy. */
export async function sheetHeaders(
  db: DbOrTx,
  pharmacyId: string,
  timeZone: string,
  sheets: (SheetKey & { productName: string; batchNumber: string | null; unit: string })[],
): Promise<Map<string, SheetHeader>> {
  const result = new Map<string, SheetHeader>();
  if (sheets.length === 0) return result;
  const productIds = [...new Set(sheets.map((s) => s.productId))];
  const batchIds = [...new Set(sheets.flatMap((s) => (s.batchId ? [s.batchId] : [])))];
  const productRows = await db
    .select({
      id: products.id,
      name: products.name,
      strength: products.strength,
      packSize: products.packSize,
      manufacturer: products.manufacturer,
      unit: products.unit,
    })
    .from(products)
    .where(and(eq(products.pharmacyId, pharmacyId), inArray(products.id, productIds)));
  const batchRows = batchIds.length
    ? await db
        .select({
          id: batches.id,
          batchNumber: batches.batchNumber,
          manufacturer: batches.manufacturer,
          createdAt: batches.createdAt,
          supplier: suppliers.name,
          receivedAt: purchases.receivedAt,
        })
        .from(batches)
        .leftJoin(purchases, eq(purchases.id, batches.purchaseId))
        .leftJoin(suppliers, eq(suppliers.id, purchases.supplierId))
        .where(and(eq(batches.pharmacyId, pharmacyId), inArray(batches.id, batchIds)))
    : [];
  // The movement that brought each lot in: how many, when, and from where.
  const arrivals = batchIds.length
    ? await db
        .selectDistinctOn([stockMovements.batchId], {
          batchId: stockMovements.batchId,
          type: stockMovements.type,
          quantity: stockMovements.quantity,
          createdAt: stockMovements.createdAt,
          fromBranch: branches.name,
        })
        .from(stockMovements)
        .leftJoin(
          stockTransfers,
          and(eq(stockMovements.type, "transfer_in"), eq(stockTransfers.id, stockMovements.referenceId)),
        )
        .leftJoin(branches, eq(branches.id, stockTransfers.fromBranchId))
        .where(and(eq(stockMovements.pharmacyId, pharmacyId), inArray(stockMovements.batchId, batchIds)))
        .orderBy(stockMovements.batchId, asc(stockMovements.createdAt))
    : [];
  const productById = new Map(productRows.map((p) => [p.id, p]));
  const batchById = new Map(batchRows.map((b) => [b.id, b]));
  const arrivalOf = new Map(arrivals.map((a) => [a.batchId, a]));
  const day = (d: Date | null) =>
    d ? new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d) : null;

  for (const sheet of sheets) {
    const product = productById.get(sheet.productId);
    const batch = sheet.batchId ? batchById.get(sheet.batchId) : undefined;
    const arrival = sheet.batchId ? arrivalOf.get(sheet.batchId) : undefined;
    let source = OPENING_SOURCE;
    if (batch?.supplier) source = batch.supplier;
    else if (arrival?.type === "transfer_in") source = transferSource(arrival.fromBranch ?? "");
    else if (arrival?.type === "purchase") source = "";
    result.set(sheetParam(sheet), {
      productName: product ? registerProductName(product.name, product.strength) : sheet.productName,
      manufacturer: batch?.manufacturer ?? product?.manufacturer ?? null,
      batchNumber: batch?.batchNumber ?? sheet.batchNumber,
      packSize: product?.packSize ?? null,
      source,
      quantityReceived: arrival && arrival.quantity > 0 ? arrival.quantity : null,
      unit: product?.unit ?? sheet.unit,
      dateReceived: day(batch?.receivedAt ?? arrival?.createdAt ?? batch?.createdAt ?? null),
    });
  }
  return result;
}

/** Number of entries per form in the period (for the tabs). */
export async function registerCounts(
  db: DbOrTx,
  filter: Omit<RegisterFilter, "form">,
): Promise<Map<RegisterForm, number>> {
  const rows = await db
    .select({ form: registerEntries.form, count: sql<number>`count(*)`.mapWith(Number) })
    .from(registerEntries)
    .where(
      and(
        eq(registerEntries.pharmacyId, filter.pharmacyId),
        eq(registerEntries.branchId, filter.branchId),
        gte(registerEntries.entryDate, filter.from),
        lte(registerEntries.entryDate, filter.to),
      ),
    )
    .groupBy(registerEntries.form);
  return new Map(rows.map((row) => [row.form, row.count]));
}

/** Pharmacists on duty for the entries printed: name and licence, for the line under the table. */
export function pharmacistsOf(rows: Pick<RegisterRow, "pharmacistId" | "pharmacistName" | "pharmacistLicense">[]) {
  const seen = new Map<string, { name: string; license: string | null }>();
  for (const row of rows) {
    if (row.pharmacistId && row.pharmacistName && !seen.has(row.pharmacistId)) {
      seen.set(row.pharmacistId, { name: row.pharmacistName, license: row.pharmacistLicense });
    }
  }
  return [...seen.values()];
}

/** "Printed and signed on paper" marks of a branch, newest month first. */
export async function printMarks(db: DbOrTx, pharmacyId: string, branchId: string, since: string) {
  return db
    .select({
      form: registerPrintMarks.form,
      month: registerPrintMarks.month,
      signedOn: registerPrintMarks.signedOn,
      markedBy: users.name,
    })
    .from(registerPrintMarks)
    .leftJoin(users, eq(users.id, registerPrintMarks.markedBy))
    .where(
      and(
        eq(registerPrintMarks.pharmacyId, pharmacyId),
        eq(registerPrintMarks.branchId, branchId),
        gte(registerPrintMarks.month, since),
      ),
    )
    .orderBy(desc(registerPrintMarks.month));
}

/**
 * For each branch with register entries up to the end of `month` (YYYY-MM-01):
 * how many of the four registers of that month are not marked as printed and
 * signed. Branches that never had an entry are left out (nothing to sign yet).
 */
export async function unsignedRegisterForms(
  db: DbOrTx,
  pharmacyId: string,
  branchIds: string[],
  month: string,
  monthEnd: string,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (branchIds.length === 0) return result;
  const started = await db
    .selectDistinct({ branchId: registerEntries.branchId })
    .from(registerEntries)
    .where(
      and(
        eq(registerEntries.pharmacyId, pharmacyId),
        inArray(registerEntries.branchId, branchIds),
        lte(registerEntries.entryDate, monthEnd),
      ),
    );
  if (started.length === 0) return result;
  const marked = await db
    .select({ branchId: registerPrintMarks.branchId, count: sql<number>`count(*)`.mapWith(Number) })
    .from(registerPrintMarks)
    .where(and(eq(registerPrintMarks.pharmacyId, pharmacyId), eq(registerPrintMarks.month, month)))
    .groupBy(registerPrintMarks.branchId);
  const markedOf = new Map(marked.map((m) => [m.branchId, m.count]));
  for (const { branchId } of started) {
    const missing = 4 - (markedOf.get(branchId) ?? 0);
    if (missing > 0) result.set(branchId, missing);
  }
  return result;
}
