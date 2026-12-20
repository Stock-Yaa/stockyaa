import { and, asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Tx } from "@/db";
import { branches, notifications, products, stockRequestItems, stockRequests } from "@/db/schema";

/*
 * A branch asks another for stock; any user working in the other branch can
 * send it. Both sides hear about it through notifications: the asked branch
 * while the request waits, the asking branch once it is answered.
 */

/** Products named in a notification before "+2". */
const NAMED_ITEMS = 3;

const fromBranch = alias(branches, "from_branch");
const toBranch = alias(branches, "to_branch");

const waitingKey = (requestId: string) => `stock_request:${requestId}`;
const answeredKey = (requestId: string) => `stock_request_answered:${requestId}`;

/**
 * Brings the notifications of a request in line with its status. Call in the
 * transaction that creates the request or changes its status.
 */
export async function syncRequestNotifications(
  tx: Tx,
  pharmacyId: string,
  requestId: string,
): Promise<void> {
  // Whatever was said before no longer holds.
  await tx
    .delete(notifications)
    .where(
      and(
        eq(notifications.pharmacyId, pharmacyId),
        inArray(notifications.key, [waitingKey(requestId), answeredKey(requestId)]),
      ),
    );
  const [request] = await tx
    .select({
      status: stockRequests.status,
      fromBranchId: stockRequests.fromBranchId,
      toBranchId: stockRequests.toBranchId,
      fromName: fromBranch.name,
      toName: toBranch.name,
      reason: stockRequests.declineReason,
    })
    .from(stockRequests)
    .innerJoin(fromBranch, eq(fromBranch.id, stockRequests.fromBranchId))
    .innerJoin(toBranch, eq(toBranch.id, stockRequests.toBranchId))
    .where(and(eq(stockRequests.id, requestId), eq(stockRequests.pharmacyId, pharmacyId)));
  if (!request || request.status === "cancelled") return;

  const items = await tx
    .select({ name: products.name, strength: products.strength, quantity: stockRequestItems.quantity })
    .from(stockRequestItems)
    .innerJoin(
      products,
      and(eq(products.id, stockRequestItems.productId), eq(products.pharmacyId, pharmacyId)),
    )
    .where(eq(stockRequestItems.requestId, requestId))
    .orderBy(asc(products.name));
  const named = items
    .slice(0, NAMED_ITEMS)
    .map((i) => `${[i.name, i.strength].filter(Boolean).join(" ")} × ${i.quantity}`)
    .join(", ");
  const summary = items.length > NAMED_ITEMS ? `${named}, +${items.length - NAMED_ITEMS}` : named;

  const waiting = request.status === "pending";
  await tx.insert(notifications).values({
    pharmacyId,
    branchId: waiting ? request.fromBranchId : request.toBranchId,
    type: waiting ? "stock_request" : "stock_request_answered",
    key: waiting ? waitingKey(requestId) : answeredKey(requestId),
    data: {
      requestId,
      status: request.status,
      // The branch on the other side of the reader.
      branch: waiting ? request.toName : request.fromName,
      items: summary,
      reason: request.reason,
    },
  });
}

/**
 * When the transfer that answered a request is cancelled, the stock never
 * came: the request waits for an answer again.
 */
export async function reopenRequestOfTransfer(
  tx: Tx,
  pharmacyId: string,
  transferId: string,
): Promise<void> {
  const reopened = await tx
    .update(stockRequests)
    .set({ status: "pending", transferId: null, closedBy: null, closedAt: null })
    .where(
      and(
        eq(stockRequests.transferId, transferId),
        eq(stockRequests.pharmacyId, pharmacyId),
        eq(stockRequests.status, "sent"),
      ),
    )
    .returning({ id: stockRequests.id });
  for (const { id } of reopened) await syncRequestNotifications(tx, pharmacyId, id);
}
