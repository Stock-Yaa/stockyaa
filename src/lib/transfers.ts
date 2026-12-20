import { z } from "zod";
import type { Tx } from "@/db";
import { stockTransferItems, stockTransfers, type Branch } from "@/db/schema";
import { canSwitchBranch } from "./active-branch";
import type { SessionUser } from "./auth";
import { deductStockFefo, nextTransferReference } from "./stock";
import { nonNegativeInt, requiredId } from "./validation";

/*
 * Shared by stock transfers and stock requests (a request is answered by
 * sending a transfer).
 */

const MAX_ITEMS = 200;
const MAX_QUANTITY = 1_000_000;

/** Line items arrive as a JSON string in a hidden field. */
function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Product and quantity lines of a transfer or request form; `quantity` validates each quantity. */
export const stockLines = (quantity: typeof nonNegativeInt) =>
  z.preprocess(
    parseJson,
    z
      .array(
        z.object({
          productId: requiredId,
          quantity: quantity.refine((v) => v <= MAX_QUANTITY, "common.invalidNumber"),
        }),
        { error: "transfers.itemsRequired" },
      )
      .min(1, "transfers.itemsRequired")
      .max(MAX_ITEMS, "common.tooLong"),
  );

/** Units per product; the same product on two lines counts as one. */
export function quantitiesOf(lines: { productId: string; quantity: number }[]): Map<string, number> {
  const quantities = new Map<string, number>();
  for (const line of lines) {
    quantities.set(line.productId, (quantities.get(line.productId) ?? 0) + line.quantity);
  }
  return quantities;
}

/** Who may act for `branchId`: admins anywhere, others only in the branch they are working in. */
export function actsFor(user: Pick<SessionUser, "role">, branch: Pick<Branch, "id">, branchId: string): boolean {
  return canSwitchBranch(user) || branch.id === branchId;
}

/**
 * Takes stock out of a branch (earliest expiry first) and puts it in transit
 * to another one; each batch taken becomes one line of the transfer. Returns
 * the transfer's id. Throws InsufficientStockError when there is not enough.
 */
export async function sendStock(
  tx: Tx,
  input: {
    pharmacyId: string;
    fromBranchId: string;
    toBranchId: string;
    quantities: Map<string, number>;
    notes: string | null;
    today: string;
    userId: string;
  },
): Promise<string> {
  const reference = await nextTransferReference(tx, input.pharmacyId, input.today, input.fromBranchId);
  const [transfer] = await tx
    .insert(stockTransfers)
    .values({
      pharmacyId: input.pharmacyId,
      reference,
      fromBranchId: input.fromBranchId,
      toBranchId: input.toBranchId,
      notes: input.notes,
      sentBy: input.userId,
    })
    .returning({ id: stockTransfers.id });

  for (const [productId, quantity] of input.quantities) {
    const taken = await deductStockFefo(tx, {
      pharmacyId: input.pharmacyId,
      branchId: input.fromBranchId,
      productId,
      quantity,
      today: input.today,
      type: "transfer_out",
      referenceId: transfer.id,
      userId: input.userId,
    });
    await tx.insert(stockTransferItems).values(
      taken.map((part) => ({
        transferId: transfer.id,
        productId,
        sourceBatchId: part.batchId,
        batchNumber: part.batchNumber,
        expiryDate: part.expiryDate,
        quantity: part.quantity,
        costPrice: part.costPrice,
      })),
    );
  }
  return transfer.id;
}
