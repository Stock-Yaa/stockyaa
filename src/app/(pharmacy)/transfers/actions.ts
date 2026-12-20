"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, type Tx } from "@/db";
import {
  batches,
  branches,
  products,
  stockTransferItems,
  stockTransfers,
  type StockTransfer,
} from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { transferSource } from "@/lib/register-rules";
import { writeReceiptEntries, type ReceivedLine } from "@/lib/registers";
import { InsufficientStockError, addBatch, changeBatchQuantity } from "@/lib/stock";
import { reopenRequestOfTransfer } from "@/lib/stock-requests";
import { actsFor, quantitiesOf, sendStock, stockLines } from "@/lib/transfers";
import { formToObject, optionalText, positiveInt, requiredId } from "@/lib/validation";

const transferSchema = z.object({
  toBranchId: requiredId,
  notes: optionalText(),
  items: stockLines(positiveInt),
});

/**
 * Sends stock from the current branch to another one. The units leave this
 * branch now (earliest expiry first) and wait "in transit" until the other
 * branch receives them; each batch taken becomes one line of the transfer.
 */
export async function createTransfer(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) {
    return { ok: false, message: t("branches.changedElsewhere") };
  }

  const parsed = transferSchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)),
    };
  }
  const { toBranchId, notes, items } = parsed.data;
  if (toBranchId === branch.id) {
    return { ok: false, fieldErrors: { toBranchId: t("transfers.sameBranch") } };
  }

  const quantities = quantitiesOf(items);

  const db = await getDb();
  const [destination] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(
      and(
        eq(branches.id, toBranchId),
        eq(branches.pharmacyId, pharmacy.id),
        eq(branches.isActive, true),
      ),
    )
    .limit(1);
  if (!destination) return { ok: false, fieldErrors: { toBranchId: t("common.invalidChoice") } };

  const productRows = await db
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(and(eq(products.pharmacyId, pharmacy.id), inArray(products.id, [...quantities.keys()])));
  if (productRows.length !== quantities.size) {
    return { ok: false, fieldErrors: { items: t("common.invalidChoice") } };
  }
  const productName = new Map(productRows.map((p) => [p.id, p.name]));

  const today = todayInTimezone(pharmacy.timezone);
  let transferId: string;
  try {
    transferId = await db.transaction((tx) =>
      sendStock(tx, {
        pharmacyId: pharmacy.id,
        fromBranchId: branch.id,
        toBranchId,
        quantities,
        notes,
        today,
        userId: user.id,
      }),
    );
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      // Stock on screen was stale; the transaction rolled back, nothing was sent.
      return {
        ok: false,
        message: t("transfers.insufficientStock", {
          name: productName.get(error.productId) ?? "",
          available: error.available,
        }),
      };
    }
    throw error;
  }

  revalidatePath("/transfers");
  revalidatePath("/inventory");
  redirect(`/transfers/${transferId}`);
}

/** The transfer with this id, locked for the rest of the transaction, if it is in transit. */
async function lockInTransit(
  tx: Tx,
  pharmacyId: string,
  id: string,
): Promise<StockTransfer | "missing" | "closed"> {
  const [transfer] = await tx
    .select()
    .from(stockTransfers)
    .where(and(eq(stockTransfers.id, id), eq(stockTransfers.pharmacyId, pharmacyId)))
    .for("update");
  if (!transfer) return "missing";
  return transfer.status === "in_transit" ? transfer : "closed";
}

/** Adds a transfer's batches to the receiving branch. */
export async function receiveTransfer(id: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };

  const db = await getDb();
  const refusal = await db.transaction(async (tx): Promise<MessageKey | null> => {
    const transfer = await lockInTransit(tx, pharmacy.id, id);
    if (transfer === "missing") return "common.notFound";
    if (transfer === "closed") return "transfers.notInTransit";
    if (!actsFor(user, branch, transfer.toBranchId)) return "transfers.notAllowedReceive";

    // The manufacturer comes from the sending branch's batch, when it still exists.
    const items = await tx
      .select({ item: stockTransferItems, manufacturer: batches.manufacturer })
      .from(stockTransferItems)
      .leftJoin(
        batches,
        and(eq(batches.id, stockTransferItems.sourceBatchId), eq(batches.pharmacyId, pharmacy.id)),
      )
      .where(eq(stockTransferItems.transferId, transfer.id));
    const received: ReceivedLine[] = [];
    for (const { item, manufacturer } of items) {
      const batch = await addBatch(tx, {
        pharmacyId: pharmacy.id,
        branchId: transfer.toBranchId,
        productId: item.productId,
        quantity: item.quantity,
        costPrice: item.costPrice,
        batchNumber: item.batchNumber,
        expiryDate: item.expiryDate,
        manufacturer,
        type: "transfer_in",
        referenceId: transfer.id,
        userId: user.id,
      });
      received.push({
        sourceId: item.id,
        productId: item.productId,
        quantity: item.quantity,
        batchId: batch.id,
        batchNumber: item.batchNumber,
        manufacturer,
      });
    }
    // ข.ย.9 of the receiving branch: drugs that arrived from another branch.
    const [from] = await tx
      .select({ name: branches.name })
      .from(branches)
      .where(and(eq(branches.id, transfer.fromBranchId), eq(branches.pharmacyId, pharmacy.id)));
    await writeReceiptEntries(tx, {
      pharmacyId: pharmacy.id,
      branchId: transfer.toBranchId,
      day: todayInTimezone(pharmacy.timezone),
      sourceType: "transfer_item",
      documentId: transfer.id,
      documentNo: transfer.reference,
      counterpartyName: transferSource(from?.name ?? ""),
      lines: received,
    });
    await tx
      .update(stockTransfers)
      .set({ status: "received", closedBy: user.id, closedAt: new Date() })
      .where(eq(stockTransfers.id, transfer.id));
    return null;
  });
  if (refusal) return { ok: false, message: t(refusal) };

  revalidatePath("/transfers");
  revalidatePath("/inventory");
  return { ok: true, message: t("transfers.received") };
}

/** Cancels a transfer in transit: its units go back into the sending branch's batches. */
export async function cancelTransfer(id: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };

  const db = await getDb();
  const refusal = await db.transaction(async (tx): Promise<MessageKey | null> => {
    const transfer = await lockInTransit(tx, pharmacy.id, id);
    if (transfer === "missing") return "common.notFound";
    if (transfer === "closed") return "transfers.notInTransit";
    if (!actsFor(user, branch, transfer.fromBranchId)) return "transfers.notAllowedCancel";

    const items = await tx
      .select()
      .from(stockTransferItems)
      .where(eq(stockTransferItems.transferId, transfer.id));
    const sourceIds = items.flatMap((item) => (item.sourceBatchId ? [item.sourceBatchId] : []));
    const stillThere = new Set(
      sourceIds.length === 0
        ? []
        : (
            await tx
              .select({ id: batches.id })
              .from(batches)
              .where(
                and(inArray(batches.id, sourceIds), eq(batches.branchId, transfer.fromBranchId)),
              )
          ).map((b) => b.id),
    );
    for (const item of items) {
      const common = {
        pharmacyId: pharmacy.id,
        branchId: transfer.fromBranchId,
        type: "transfer_in" as const,
        referenceId: transfer.id,
        userId: user.id,
      };
      if (item.sourceBatchId && stillThere.has(item.sourceBatchId)) {
        await changeBatchQuantity(tx, {
          ...common,
          batchId: item.sourceBatchId,
          delta: item.quantity,
        });
      } else {
        // The original batch is gone; put the units back as a batch of their own.
        await addBatch(tx, {
          ...common,
          productId: item.productId,
          quantity: item.quantity,
          costPrice: item.costPrice,
          batchNumber: item.batchNumber,
          expiryDate: item.expiryDate,
        });
      }
    }
    await tx
      .update(stockTransfers)
      .set({ status: "cancelled", closedBy: user.id, closedAt: new Date() })
      .where(eq(stockTransfers.id, transfer.id));
    await reopenRequestOfTransfer(tx, pharmacy.id, transfer.id);
    return null;
  });
  if (refusal) return { ok: false, message: t(refusal) };

  revalidatePath("/transfers");
  revalidatePath("/inventory");
  return { ok: true, message: t("transfers.cancelled") };
}
