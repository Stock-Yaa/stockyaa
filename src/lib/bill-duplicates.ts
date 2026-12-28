import { and, desc, eq, gte, isNull, ne, or, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { purchases } from "@/db/schema";
import { invoiceKey } from "./bill-read";

const DAY_MS = 86_400_000;

export type EarlierBill = {
  /** Our number of the purchase the bill seems to be entered as. */
  reference: string;
  /** True when the invoice number is the same, false when only the total is. */
  sameInvoice: boolean;
};

/**
 * A purchase this bill was probably entered as before. In any branch: a bill
 * is delivered once. Returns only the reference, nothing else of a purchase
 * that may belong to another branch. Without an invoice number, the same
 * total within 60 days counts; without a supplier on either side, any supplier.
 */
export async function findEarlierBill(
  tx: Tx,
  pharmacyId: string,
  bill: { supplierId: string | null; supplierInvoice: string | null; total: number },
): Promise<EarlierBill | null> {
  const key = invoiceKey(bill.supplierInvoice);
  const [earlier] = await tx
    .select({ reference: purchases.reference })
    .from(purchases)
    .where(
      and(
        eq(purchases.pharmacyId, pharmacyId),
        ne(purchases.status, "cancelled"),
        bill.supplierId
          ? or(eq(purchases.supplierId, bill.supplierId), isNull(purchases.supplierId))
          : undefined,
        key
          ? // The same as invoiceKey, in SQL.
            sql`regexp_replace(lower(${purchases.supplierInvoice}), '[[:space:][:punct:]]', '', 'g') = ${key}`
          : and(eq(purchases.total, bill.total), gte(purchases.createdAt, new Date(Date.now() - 60 * DAY_MS))),
      ),
    )
    .orderBy(desc(purchases.createdAt))
    .limit(1);
  return earlier ? { reference: earlier.reference, sameInvoice: key !== "" } : null;
}
