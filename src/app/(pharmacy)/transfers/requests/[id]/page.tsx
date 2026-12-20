import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { ArrowLeft, Ban, Send } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { PageHeader } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import {
  branches,
  products,
  stockRequestItems,
  stockRequests,
  stockTransferItems,
  stockTransfers,
  users,
} from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { requireBranchFeatures } from "@/lib/branch-features";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { stockPerBranch } from "@/lib/stock";
import { actsFor } from "@/lib/transfers";
import { requiredId } from "@/lib/validation";
import { TRANSFER_STATUS_LABELS } from "../../status";
import { cancelRequest } from "../actions";
import { AnswerRequest } from "../answer-forms";
import { REQUEST_STATUS_LABELS, REQUEST_STATUS_TONES } from "../status";

export const generateMetadata = pageTitle("stockRequests.title");

const fromBranch = alias(branches, "from_branch");
const toBranch = alias(branches, "to_branch");

/**
 * One stock request. While it waits, anyone in the asked branch can send the
 * stock or decline, and the asking branch can withdraw it. Admins see and
 * answer any request of the pharmacy; others only those of their branch.
 */
export default async function StockRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, f, db, { id }] = await Promise.all([getT(), getFormat(pharmacy), getDb(), params]);
  if (!requiredId.safeParse(id).success) notFound();
  await requireBranchFeatures(db, pharmacy);

  const [request] = await db
    .select({
      id: stockRequests.id,
      status: stockRequests.status,
      notes: stockRequests.notes,
      createdAt: stockRequests.createdAt,
      requestedBy: stockRequests.requestedBy,
      closedAt: stockRequests.closedAt,
      closedBy: stockRequests.closedBy,
      declineReason: stockRequests.declineReason,
      fromBranchId: stockRequests.fromBranchId,
      toBranchId: stockRequests.toBranchId,
      fromName: fromBranch.name,
      toName: toBranch.name,
      transferId: stockRequests.transferId,
      transferReference: stockTransfers.reference,
      transferStatus: stockTransfers.status,
    })
    .from(stockRequests)
    .innerJoin(fromBranch, eq(fromBranch.id, stockRequests.fromBranchId))
    .innerJoin(toBranch, eq(toBranch.id, stockRequests.toBranchId))
    .leftJoin(stockTransfers, eq(stockTransfers.id, stockRequests.transferId))
    .where(and(eq(stockRequests.id, id), eq(stockRequests.pharmacyId, pharmacy.id)))
    .limit(1);
  if (!request) notFound();
  const isAsked = actsFor(user, branch, request.fromBranchId);
  const isAsking = actsFor(user, branch, request.toBranchId);
  if (!isAsked && !isAsking) notFound();

  const people = [request.requestedBy, request.closedBy].filter((v): v is string => v !== null);
  const [items, names, sentRows] = await Promise.all([
    db
      .select({
        productId: products.id,
        name: products.name,
        strength: products.strength,
        unit: products.unit,
        quantity: stockRequestItems.quantity,
      })
      .from(stockRequestItems)
      .innerJoin(
        products,
        and(eq(products.id, stockRequestItems.productId), eq(products.pharmacyId, pharmacy.id)),
      )
      .where(eq(stockRequestItems.requestId, request.id))
      .orderBy(asc(products.name)),
    people.length === 0
      ? []
      : db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(and(inArray(users.id, people), eq(users.pharmacyId, pharmacy.id))),
    request.transferId
      ? db
          .select({
            productId: stockTransferItems.productId,
            quantity: sql<number>`sum(${stockTransferItems.quantity})`.mapWith(Number),
          })
          .from(stockTransferItems)
          .where(eq(stockTransferItems.transferId, request.transferId))
          .groupBy(stockTransferItems.productId)
      : [],
  ]);
  const nameOf = (userId: string | null) => names.find((u) => u.id === userId)?.name ?? "—";

  const pending = request.status === "pending";
  const stock = pending
    ? await stockPerBranch(
        db,
        pharmacy.id,
        todayInTimezone(pharmacy.timezone),
        items.map((item) => item.productId),
      )
    : null;
  const sent = new Map(sentRows.map((row) => [row.productId, row.quantity]));
  const lines = items.map((item) => ({
    productId: item.productId,
    label: [item.name, item.strength].filter(Boolean).join(" "),
    unit: item.unit,
    requested: item.quantity,
    available: stock?.get(item.productId)?.get(request.fromBranchId) ?? 0,
  }));

  const closedLabels = {
    sent: [t("transfers.sentAt"), t("transfers.sentBy")],
    declined: [t("stockRequests.declinedAt"), t("stockRequests.declinedBy")],
    cancelled: [t("transfers.cancelledAt"), t("transfers.cancelledBy")],
  };
  const details = [
    { label: t("stockRequests.askedBranch"), value: request.fromName },
    { label: t("stockRequests.forBranch"), value: request.toName },
    { label: t("stockRequests.requestedAt"), value: f.dateTime(request.createdAt) },
    { label: t("stockRequests.requestedBy"), value: nameOf(request.requestedBy) },
    ...(request.status === "pending"
      ? []
      : [
          { label: closedLabels[request.status][0], value: f.dateTime(request.closedAt) },
          { label: closedLabels[request.status][1], value: nameOf(request.closedBy) },
        ]),
    ...(request.transferStatus
      ? [
          {
            label: t("stockRequests.transferStatus"),
            value: t(TRANSFER_STATUS_LABELS[request.transferStatus]),
          },
        ]
      : []),
  ];
  const texts = [
    { label: t("common.notes"), value: request.notes },
    { label: t("stockRequests.reason"), value: request.declineReason },
  ].filter((row) => row.value);

  return (
    <>
      <PageHeader title={t("stockRequests.titleFor", { branch: request.toName })}>
        <Link href="/transfers/requests" className={buttonClass({ variant: "outline" })}>
          <ArrowLeft />
          {t("common.back")}
        </Link>
        {pending && isAsking && (
          <ConfirmButton
            action={cancelRequest.bind(null, request.id)}
            title={t("stockRequests.cancelTitle")}
            body={t("stockRequests.cancelBody", { branch: request.fromName })}
            confirmLabel={t("stockRequests.cancel")}
            cancelLabel={t("common.back")}
            variant="outline"
          >
            <Ban />
            {t("stockRequests.cancel")}
          </ConfirmButton>
        )}
        {request.transferId && (
          <Link href={`/transfers/${request.transferId}`} className={buttonClass()}>
            <Send />
            {t("stockRequests.viewTransfer", { reference: request.transferReference ?? "" })}
          </Link>
        )}
      </PageHeader>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>{t("stockRequests.details")}</CardTitle>
          <Badge tone={REQUEST_STATUS_TONES[request.status]}>
            {t(REQUEST_STATUS_LABELS[request.status])}
          </Badge>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {details.map((row) => (
              <div key={row.label} className="min-w-0">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="mt-0.5 break-words">{row.value}</dd>
              </div>
            ))}
            {texts.map((row) => (
              <div key={row.label} className="min-w-0 sm:col-span-2 lg:col-span-4">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="mt-0.5 break-words whitespace-pre-line">{row.value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <h2 className="mb-3 text-base font-semibold">{t("transfers.items")}</h2>
      {pending && isAsked ? (
        <AnswerRequest requestId={request.id} lines={lines} />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>{t("transfers.product")}</TH>
              <TH className="text-right">{t("stockRequests.requested")}</TH>
              {pending && (
                <TH className="text-right">
                  {t("stockRequests.inStockAt", { branch: request.fromName })}
                </TH>
              )}
              {request.transferId && <TH className="text-right">{t("stockRequests.sentUnits")}</TH>}
            </tr>
          </THead>
          <TBody>
            {lines.map((line) => (
              <TR key={line.productId}>
                <TD className="font-medium">{line.label}</TD>
                <TD className="text-right whitespace-nowrap tabular-nums">
                  {f.number(line.requested)} {line.unit}
                </TD>
                {pending && (
                  <TD className="text-right tabular-nums">{f.number(line.available)}</TD>
                )}
                {request.transferId && (
                  <TD className="text-right tabular-nums">
                    {f.number(sent.get(line.productId) ?? 0)}
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}
