import { and, asc, count, eq, ilike, or } from "drizzle-orm";
import { Boxes, Inbox, Send } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Pagination, SearchInput } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { products } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { requireBranchFeatures } from "@/lib/branch-features";
import { listBranches } from "@/lib/branches";
import { todayInTimezone } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { PAGE_SIZE, likePattern, pageCountOf, parsePage } from "@/lib/pagination";
import { stockPerBranch } from "@/lib/stock";
import { cn } from "@/lib/utils";

export const generateMetadata = pageTitle("nav.stockByBranch");

/**
 * Sellable stock of every active product in each active branch: shows where a
 * product runs short and which branch could send some. Open to every role, so
 * it shows quantities only, never costs. Quantities at or below the product's
 * reorder level are highlighted.
 */
export default async function StockByBranchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { pharmacy, branch } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([
    getT(),
    getFormat(pharmacy),
    getDb(),
    searchParams,
  ]);
  await requireBranchFeatures(db, pharmacy);
  const page = parsePage(params.page);
  const today = todayInTimezone(pharmacy.timezone);

  const pattern = params.q ? likePattern(params.q) : null;
  const where = and(
    eq(products.pharmacyId, pharmacy.id),
    eq(products.isActive, true),
    pattern
      ? or(
          ilike(products.name, pattern),
          ilike(products.genericName, pattern),
          ilike(products.barcode, pattern),
        )
      : undefined,
  );

  const [allBranches, [{ total }], rows] = await Promise.all([
    listBranches(db, pharmacy.id),
    db.select({ total: count() }).from(products).where(where),
    db
      .select({
        id: products.id,
        name: products.name,
        strength: products.strength,
        unit: products.unit,
        reorderLevel: products.reorderLevel,
      })
      .from(products)
      .where(where)
      .orderBy(asc(products.name))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
  ]);

  const stock = await stockPerBranch(db, pharmacy.id, today, rows.map((r) => r.id));
  // Every active branch, including those the user does not work in.
  const branches = allBranches.filter((b) => b.isActive);

  return (
    <>
      <PageHeader
        title={t("inventory.byBranchTitle")}
        description={t("inventory.byBranchDescription")}
      >
        {branches.length > 1 && (
          <>
            <Link href="/transfers/new" className={buttonClass({ variant: "outline" })}>
              <Send />
              {t("transfers.new")}
            </Link>
            <Link href="/transfers/requests/new" className={buttonClass()}>
              <Inbox />
              {t("stockRequests.new")}
            </Link>
          </>
        )}
      </PageHeader>

      <Toolbar>
        <SearchInput placeholder={t("inventory.byBranchSearch")} />
      </Toolbar>

      {rows.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title={params.q ? t("common.noResults") : t("inventory.byBranchEmpty")}
          hint={params.q ? t("common.noResultsHint") : undefined}
        />
      ) : (
        <>
          <Table>
            <THead>
              <tr>
                <TH>{t("inventory.product")}</TH>
                {branches.map((b) => (
                  <TH key={b.id} className="text-right whitespace-nowrap">
                    {b.name}
                    {b.id === branch.id && branches.length > 1 && (
                      <span className="block text-xs font-normal">{t("transfers.thisBranch")}</span>
                    )}
                  </TH>
                ))}
                <TH className="text-right">{t("inventory.byBranchTotal")}</TH>
                {branches.length > 1 && <TH className="text-right">{t("common.actions")}</TH>}
              </tr>
            </THead>
            <TBody>
              {rows.map((product) => {
                const perBranch = branches.map((b) => stock.get(product.id)?.get(b.id) ?? 0);
                const sum = perBranch.reduce((a, b) => a + b, 0);
                const label = [product.name, product.strength].filter(Boolean).join(" ");
                const elsewhere = sum - (stock.get(product.id)?.get(branch.id) ?? 0);
                return (
                  <TR key={product.id}>
                    <TD>
                      <span className="font-medium">{label}</span>
                      <span className="ml-1 text-xs text-muted-foreground">{product.unit}</span>
                    </TD>
                    {perBranch.map((value, index) => (
                      <TD
                        key={branches[index].id}
                        className={cn(
                          "text-right tabular-nums",
                          value === 0
                            ? "text-destructive"
                            : value <= product.reorderLevel && "font-medium text-warning",
                        )}
                      >
                        {f.number(value)}
                      </TD>
                    ))}
                    <TD className="text-right font-medium tabular-nums">{f.number(sum)}</TD>
                    {branches.length > 1 && (
                      <TD className="text-right">
                        {elsewhere > 0 && (
                          <Link
                            href={`/transfers/requests/new?product=${product.id}`}
                            aria-label={t("stockRequests.requestProduct", { name: label })}
                            className={buttonClass({ variant: "outline", size: "sm" })}
                          >
                            <Inbox />
                            {t("stockRequests.request")}
                          </Link>
                        )}
                      </TD>
                    )}
                  </TR>
                );
              })}
            </TBody>
          </Table>
          <p className="mt-2 text-xs text-muted-foreground">{t("inventory.byBranchLegend")}</p>
          <Pagination page={page} pageCount={pageCountOf(total)} />
        </>
      )}
    </>
  );
}
