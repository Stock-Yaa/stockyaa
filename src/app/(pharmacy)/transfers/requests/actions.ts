"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, type Tx } from "@/db";
import {
  branches,
  products,
  stockRequestItems,
  stockRequests,
  type StockRequest,
} from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { fieldErrorsFrom, type ActionState } from "@/lib/action";
import { branchChanged } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { InsufficientStockError } from "@/lib/stock";
import { syncRequestNotifications } from "@/lib/stock-requests";
import { actsFor, quantitiesOf, sendStock, stockLines } from "@/lib/transfers";
import {
  formToObject,
  nonNegativeInt,
  optionalText,
  positiveInt,
  requiredId,
} from "@/lib/validation";

// The bell in the header counts requests too, so refresh the whole layout.
const revalidate = () => revalidatePath("/", "layout");

const requestSchema = z.object({
  fromBranchId: requiredId,
  notes: optionalText(),
  items: stockLines(positiveInt),
});

/** Asks another branch to send stock to the current one. Any user may ask. */
export async function createRequest(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) {
    return { ok: false, message: t("branches.changedElsewhere") };
  }
  const parsed = requestSchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)),
    };
  }
  const { fromBranchId, notes, items } = parsed.data;
  if (fromBranchId === branch.id) {
    return { ok: false, fieldErrors: { fromBranchId: t("stockRequests.sameBranch") } };
  }
  const quantities = quantitiesOf(items);

  const db = await getDb();
  const asked = await db.$count(
    branches,
    and(
      eq(branches.id, fromBranchId),
      eq(branches.pharmacyId, pharmacy.id),
      eq(branches.isActive, true),
    ),
  );
  if (asked === 0) return { ok: false, fieldErrors: { fromBranchId: t("common.invalidChoice") } };
  const known = await db.$count(
    products,
    and(
      eq(products.pharmacyId, pharmacy.id),
      eq(products.isActive, true),
      inArray(products.id, [...quantities.keys()]),
    ),
  );
  if (known !== quantities.size) {
    return { ok: false, fieldErrors: { items: t("common.invalidChoice") } };
  }

  const requestId = await db.transaction(async (tx) => {
    const [request] = await tx
      .insert(stockRequests)
      .values({
        pharmacyId: pharmacy.id,
        fromBranchId,
        toBranchId: branch.id,
        notes,
        requestedBy: user.id,
      })
      .returning({ id: stockRequests.id });
    await tx.insert(stockRequestItems).values(
      [...quantities].map(([productId, quantity]) => ({
        requestId: request.id,
        productId,
        quantity,
      })),
    );
    await syncRequestNotifications(tx, pharmacy.id, request.id);
    return request.id;
  });

  revalidate();
  redirect(`/transfers/requests/${requestId}`);
}

/** The request with this id, locked for the rest of the transaction, if it still waits for an answer. */
async function lockPending(
  tx: Tx,
  pharmacyId: string,
  id: string,
): Promise<StockRequest | "missing" | "closed"> {
  const [request] = await tx
    .select()
    .from(stockRequests)
    .where(and(eq(stockRequests.id, id), eq(stockRequests.pharmacyId, pharmacyId)))
    .for("update");
  if (!request) return "missing";
  return request.status === "pending" ? request : "closed";
}

const sendSchema = z.object({ requestId: requiredId, items: stockLines(nonNegativeInt) });

/**
 * Answers a request by sending stock: anyone working in the asked branch may.
 * Quantities can differ from what was asked, and 0 leaves a product out. The
 * stock leaves as a normal transfer, which the asking branch then receives.
 */
export async function sendRequest(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) {
    return { ok: false, message: t("branches.changedElsewhere") };
  }
  const parsed = sendSchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)),
    };
  }
  const quantities = quantitiesOf(parsed.data.items.filter((item) => item.quantity > 0));
  if (quantities.size === 0) return { ok: false, message: t("stockRequests.nothingToSend") };

  const db = await getDb();
  let result: { transferId: string } | { refusal: MessageKey };
  try {
    result = await db.transaction(
      async (tx): Promise<{ transferId: string } | { refusal: MessageKey }> => {
        const request = await lockPending(tx, pharmacy.id, parsed.data.requestId);
        if (request === "missing") return { refusal: "common.notFound" };
        if (request === "closed") return { refusal: "stockRequests.notPending" };
        if (!actsFor(user, branch, request.fromBranchId)) {
          return { refusal: "stockRequests.notAllowedAnswer" };
        }
        const asked = await tx
          .select({ productId: stockRequestItems.productId })
          .from(stockRequestItems)
          .where(eq(stockRequestItems.requestId, request.id));
        const askedIds = new Set(asked.map((row) => row.productId));
        if ([...quantities.keys()].some((id) => !askedIds.has(id))) {
          return { refusal: "common.invalidChoice" };
        }

        const transferId = await sendStock(tx, {
          pharmacyId: pharmacy.id,
          fromBranchId: request.fromBranchId,
          toBranchId: request.toBranchId,
          quantities,
          notes: request.notes,
          today: todayInTimezone(pharmacy.timezone),
          userId: user.id,
        });
        await tx
          .update(stockRequests)
          .set({ status: "sent", transferId, closedBy: user.id, closedAt: new Date() })
          .where(eq(stockRequests.id, request.id));
        await syncRequestNotifications(tx, pharmacy.id, request.id);
        return { transferId };
      },
    );
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      // Stock on screen was stale; the transaction rolled back, nothing was sent.
      const [product] = await db
        .select({ name: products.name })
        .from(products)
        .where(and(eq(products.id, error.productId), eq(products.pharmacyId, pharmacy.id)));
      revalidate();
      return {
        ok: false,
        message: t("stockRequests.insufficientStock", {
          name: product?.name ?? "",
          available: error.available,
        }),
      };
    }
    throw error;
  }
  if ("refusal" in result) return { ok: false, message: t(result.refusal) };

  revalidate();
  redirect(`/transfers/${result.transferId}`);
}

const declineSchema = z.object({ requestId: requiredId, reason: optionalText(300) });

/** The asked branch cannot send: closes the request, with an optional reason. */
export async function declineRequest(formData: FormData): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (branchChanged(formData, branch)) {
    return { ok: false, message: t("branches.changedElsewhere") };
  }
  const parsed = declineSchema.safeParse(formToObject(formData));
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: fieldErrorsFrom(parsed.error, (m) => t(m as MessageKey)),
    };
  }
  const { requestId, reason } = parsed.data;

  const db = await getDb();
  const refusal = await db.transaction(async (tx): Promise<MessageKey | null> => {
    const request = await lockPending(tx, pharmacy.id, requestId);
    if (request === "missing") return "common.notFound";
    if (request === "closed") return "stockRequests.notPending";
    if (!actsFor(user, branch, request.fromBranchId)) return "stockRequests.notAllowedAnswer";
    await tx
      .update(stockRequests)
      .set({ status: "declined", declineReason: reason, closedBy: user.id, closedAt: new Date() })
      .where(eq(stockRequests.id, request.id));
    await syncRequestNotifications(tx, pharmacy.id, request.id);
    return null;
  });
  if (refusal) return { ok: false, message: t(refusal) };

  revalidate();
  return { ok: true, message: t("stockRequests.declined") };
}

/** The asking branch no longer needs the stock. */
export async function cancelRequest(id: string): Promise<ActionState> {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  if (!requiredId.safeParse(id).success) return { ok: false, message: t("common.notFound") };

  const db = await getDb();
  const refusal = await db.transaction(async (tx): Promise<MessageKey | null> => {
    const request = await lockPending(tx, pharmacy.id, id);
    if (request === "missing") return "common.notFound";
    if (request === "closed") return "stockRequests.notPending";
    if (!actsFor(user, branch, request.toBranchId)) return "stockRequests.notAllowedCancel";
    await tx
      .update(stockRequests)
      .set({ status: "cancelled", closedBy: user.id, closedAt: new Date() })
      .where(eq(stockRequests.id, request.id));
    await syncRequestNotifications(tx, pharmacy.id, request.id);
    return null;
  });
  if (refusal) return { ok: false, message: t(refusal) };

  revalidate();
  return { ok: true, message: t("stockRequests.cancelled") };
}
