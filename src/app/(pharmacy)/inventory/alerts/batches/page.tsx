import { and, asc, count, desc, eq, ilike, or } from "drizzle-orm";
import { ArrowLeft, CircleCheck, SearchX } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Pagination, SearchInput } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { batches, drugTmtProducts, products, purchases } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { incompleteBatch, pickManufacturer } from "@/lib/batch-details";
import { branchScope, inScope } from "@/lib/branches";
import { getFormat } from "@/lib/format-server";
import { LEGAL_CLASS_LABEL, LEGAL_CLASS_TONE } from "@/lib/legal-class-labels";
import { pageTitle } from "@/lib/metadata";
import { PAGE_SIZE, likePattern, pageCountOf, parsePage } from "@/lib/pagination";
import { CompleteBatchButton } from "./complete-batch-form";

export const generateMetadata = pageTitle("inventory.batchesToComplete");

/**
 * Drug batches of the current branch that have stock but no lot number or no
 * expiry date (usually opening stock). Staff copy the details from the box.
 */
export default async function BatchesToCompletePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { pharmacy, branch } = await requirePharmacy();
  const [t, f, db] = await Promise.all([getT(), getFormat(pharmacy), getDb()]);
  const { q, page: pageParam } = await searchParams;
  const page = parsePage(pageParam);
  const pattern = q?.trim() ? likePattern(q.trim()) : null;

  const where = and(
    eq(batches.pharmacyId, pharmacy.id),
    inScope(batches, branchScope(branch)),
    incompleteBatch(),
    pattern
      ? or(
          ilike(products.name, pattern),
          ilike(products.genericName, pattern),
          ilike(products.barcode, pattern),
          ilike(batches.batchNumber, pattern),
        )
      : undefined,
  );

  const [[{ total }], [{ all }]] = await Promise.all([
    db
      .select({ total: count() })
      .from(batches)
      .innerJoin(products, eq(products.id, batches.productId))
      .where(where),
    db
      .select({ all: count() })
      .from(batches)
      .innerJoin(products, eq(products.id, batches.productId))
      .where(
        and(eq(batches.pharmacyId, pharmacy.id), inScope(batches, branchScope(branch)), incompleteBatch()),
      ),
  ]);
  const pageCount = pageCountOf(total, PAGE_SIZE);
  const current = Math.min(page, pageCount);

  const rows = await db
    .select({
      id: batches.id,
      batchNumber: batches.batchNumber,
      expiryDate: batches.expiryDate,
      manufacturer: batches.manufacturer,
      quantity: batches.quantity,
      createdAt: batches.createdAt,
      productName: products.name,
      strength: products.strength,
      dosageForm: products.dosageForm,
      unit: products.unit,
      legalClass: products.legalClass,
      productManufacturer: products.manufacturer,
      tmtManufacturer: drugTmtProducts.manufacturer,
      purchaseReference: purchases.reference,
    })
    .from(batches)
    .innerJoin(products, eq(products.id, batches.productId))
    .leftJoin(drugTmtProducts, eq(drugTmtProducts.tpuId, products.tpuId))
    .leftJoin(
      purchases,
      and(eq(purchases.id, batches.purchaseId), eq(purchases.pharmacyId, pharmacy.id)),
    )
    .where(where)
    .orderBy(asc(products.name), desc(batches.quantity), asc(batches.id))
    .limit(PAGE_SIZE)
    .offset((current - 1) * PAGE_SIZE);

  return (
    <>
      <PageHeader
        title={t("inventory.batchesToComplete")}
        description={t("inventory.batchesToCompleteDescription")}
      >
        <Link href="/inventory/alerts" className={buttonClass({ variant: "outline" })}>
          <ArrowLeft />
          {t("common.back")}
        </Link>
      </PageHeader>

      <Toolbar>
        <SearchInput placeholder={t("inventory.batchesSearchPlaceholder")} />
        {total > 0 && (
          <p className="text-sm text-muted-foreground sm:ml-auto">
            {t("inventory.batchesToCompleteCount", { count: f.number(total) })}
          </p>
        )}
      </Toolbar>

      {rows.length === 0 ? (
        all === 0 ? (
          <EmptyState
            icon={CircleCheck}
            title={t("inventory.batchesAllComplete")}
            hint={t("inventory.batchesAllCompleteHint")}
          />
        ) : (
          <EmptyState icon={SearchX} title={t("common.noResults")} hint={t("inventory.noMatchHint")} />
        )
      ) : (
        <>
          <Table>
            <THead>
              <tr>
                <TH>{t("inventory.product")}</TH>
                <TH>{t("inventory.batchNumber")}</TH>
                <TH>{t("inventory.expiryDate")}</TH>
                <TH>{t("inventory.source")}</TH>
                <TH className="text-right">{t("common.quantity")}</TH>
                <TH className="text-right">{t("common.actions")}</TH>
              </tr>
            </THead>
            <TBody>
              {rows.map((row) => {
                const productName = [row.productName, row.strength].filter(Boolean).join(" ");
                return (
                  <TR key={row.id}>
                    <TD>
                      <p className="font-medium">{productName}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Badge tone={LEGAL_CLASS_TONE[row.legalClass]}>
                          {t(LEGAL_CLASS_LABEL[row.legalClass])}
                        </Badge>
                        {row.dosageForm && (
                          <span className="text-xs text-muted-foreground">{row.dosageForm}</span>
                        )}
                      </div>
                    </TD>
                    <TD>
                      {row.batchNumber?.trim() ? (
                        row.batchNumber
                      ) : (
                        <span className="text-destructive">{t("inventory.missing")}</span>
                      )}
                    </TD>
                    <TD className="whitespace-nowrap">
                      {row.expiryDate ? (
                        f.day(row.expiryDate)
                      ) : (
                        <span className="text-destructive">{t("inventory.missing")}</span>
                      )}
                    </TD>
                    <TD className="text-muted-foreground">
                      <p>{row.purchaseReference ?? t("inventory.openingStock")}</p>
                      <p className="text-xs">{f.dateTime(row.createdAt)}</p>
                    </TD>
                    <TD className="text-right whitespace-nowrap tabular-nums">
                      {f.number(row.quantity)}{" "}
                      <span className="text-muted-foreground">{row.unit}</span>
                    </TD>
                    <TD>
                      <div className="flex justify-end">
                        <CompleteBatchButton
                          batch={{
                            id: row.id,
                            productName,
                            batchNumber: row.batchNumber,
                            expiryDate: row.expiryDate,
                            manufacturer:
                              row.manufacturer ??
                              pickManufacturer(row.tmtManufacturer, row.productManufacturer),
                          }}
                        />
                      </div>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          <Pagination page={current} pageCount={pageCount} />
        </>
      )}
    </>
  );
}
