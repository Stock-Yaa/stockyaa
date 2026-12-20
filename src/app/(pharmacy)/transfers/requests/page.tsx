import { and, asc, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { ArrowRight, Inbox, Plus, Send } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { FilterSelect, Pagination } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import {
  STOCK_REQUEST_STATUSES,
  branches,
  products,
  stockRequestItems,
  stockRequests,
  users,
} from "@/db/schema";
import { getT } from "@/i18n/server";
import { canSwitchBranch } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { requireBranchFeatures } from "@/lib/branch-features";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { PAGE_SIZE, pageCountOf, parsePage } from "@/lib/pagination";
import { REQUEST_STATUS_LABELS, REQUEST_STATUS_TONES } from "./status";

export const generateMetadata = pageTitle("stockRequests.title");

const fromBranch = alias(branches, "from_branch");
const toBranch = alias(branches, "to_branch");

/** Products listed per request before "+2". */
const NAMED_ITEMS = 3;

/**
 * Stock requests made to and by the current branch, waiting ones first.
 * Admins can widen the list to every branch with `?scope=all`.
 */
export default async function StockRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ dir?: string; status?: string; scope?: string; page?: string }>;
}) {
  const { user, pharmacy, branch, branches: available } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([
    getT(),
    getFormat(pharmacy),
    getDb(),
    searchParams,
  ]);
  await requireBranchFeatures(db, pharmacy);
  const page = parsePage(params.page);
  const status = STOCK_REQUEST_STATUSES.find((s) => s === params.status);
  const canWiden = canSwitchBranch(user) && available.length > 1;
  const all = canWiden && params.scope === "all";
  const dir = !all && (params.dir === "in" || params.dir === "out") ? params.dir : undefined;

  const asked = eq(stockRequests.fromBranchId, branch.id);
  const asking = eq(stockRequests.toBranchId, branch.id);
  const where = and(
    eq(stockRequests.pharmacyId, pharmacy.id),
    all ? undefined : dir === "in" ? asked : dir === "out" ? asking : or(asked, asking),
    status ? eq(stockRequests.status, status) : undefined,
  );

  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(stockRequests).where(where),
    db
      .select({
        id: stockRequests.id,
        status: stockRequests.status,
        createdAt: stockRequests.createdAt,
        fromBranchId: stockRequests.fromBranchId,
        toBranchId: stockRequests.toBranchId,
        fromName: fromBranch.name,
        toName: toBranch.name,
        requestedBy: users.name,
      })
      .from(stockRequests)
      .innerJoin(fromBranch, eq(fromBranch.id, stockRequests.fromBranchId))
      .innerJoin(toBranch, eq(toBranch.id, stockRequests.toBranchId))
      .leftJoin(users, eq(users.id, stockRequests.requestedBy))
      .where(where)
      .orderBy(
        sql`(${stockRequests.status} = 'pending') desc`,
        desc(stockRequests.createdAt),
        desc(stockRequests.id),
      )
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
  ]);

  const items =
    rows.length === 0
      ? []
      : await db
          .select({
            requestId: stockRequestItems.requestId,
            name: products.name,
            strength: products.strength,
            quantity: stockRequestItems.quantity,
          })
          .from(stockRequestItems)
          .innerJoin(
            products,
            and(eq(products.id, stockRequestItems.productId), eq(products.pharmacyId, pharmacy.id)),
          )
          .where(inArray(stockRequestItems.requestId, rows.map((r) => r.id)))
          .orderBy(asc(products.name));
  const summary = (requestId: string) => {
    const mine = items.filter((item) => item.requestId === requestId);
    const named = mine
      .slice(0, NAMED_ITEMS)
      .map((i) => `${[i.name, i.strength].filter(Boolean).join(" ")} × ${f.number(i.quantity)}`)
      .join(", ");
    return mine.length > NAMED_ITEMS ? `${named}, +${mine.length - NAMED_ITEMS}` : named;
  };

  const filtered = Boolean(status || dir);

  return (
    <>
      <PageHeader title={t("stockRequests.title")} description={t("stockRequests.description")}>
        <Link href="/transfers" className={buttonClass({ variant: "outline" })}>
          <Send />
          {t("nav.stockTransfers")}
        </Link>
        <Link href="/transfers/requests/new" className={buttonClass()}>
          <Plus />
          {t("stockRequests.new")}
        </Link>
      </PageHeader>

      <Toolbar>
        {canWiden && (
          <FilterSelect
            param="scope"
            aria-label={t("branches.current")}
            options={[
              { value: "", label: `${t("transfers.thisBranch")}: ${branch.name}` },
              { value: "all", label: t("branches.allBranches") },
            ]}
          />
        )}
        {!all && (
          <FilterSelect
            param="dir"
            aria-label={t("transfers.direction")}
            options={[
              { value: "", label: t("stockRequests.directionAll") },
              { value: "in", label: t("stockRequests.toUs") },
              { value: "out", label: t("stockRequests.byUs") },
            ]}
          />
        )}
        <FilterSelect
          param="status"
          aria-label={t("common.status")}
          options={[
            { value: "", label: t("transfers.allStatuses") },
            ...STOCK_REQUEST_STATUSES.map((s) => ({
              value: s,
              label: t(REQUEST_STATUS_LABELS[s]),
            })),
          ]}
        />
      </Toolbar>

      {rows.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={filtered ? t("common.noResults") : t("stockRequests.empty")}
          hint={filtered ? t("common.noResultsHint") : t("stockRequests.emptyHint")}
        />
      ) : (
        <>
          <Table>
            <THead>
              <tr>
                <TH>{t("stockRequests.requestedAt")}</TH>
                <TH>
                  {t("transfers.from")} → {t("transfers.to")}
                </TH>
                <TH>{t("transfers.items")}</TH>
                <TH>{t("stockRequests.requestedBy")}</TH>
                <TH>{t("common.status")}</TH>
              </tr>
            </THead>
            <TBody>
              {rows.map((row) => {
                const toUs = row.fromBranchId === branch.id;
                return (
                  <TR key={row.id}>
                    <TD className="font-medium whitespace-nowrap">
                      <Link
                        href={`/transfers/requests/${row.id}`}
                        className="text-primary hover:underline"
                      >
                        {f.dateTime(row.createdAt)}
                      </Link>
                    </TD>
                    <TD>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span className={toUs ? "font-medium" : undefined}>{row.fromName}</span>
                        <ArrowRight className="size-3.5 text-muted-foreground" />
                        <span className={row.toBranchId === branch.id ? "font-medium" : undefined}>
                          {row.toName}
                        </span>
                        {!all && (
                          <Badge tone={toUs ? "info" : "muted"}>
                            {toUs ? t("stockRequests.toUs") : t("stockRequests.byUs")}
                          </Badge>
                        )}
                      </span>
                    </TD>
                    <TD>{summary(row.id)}</TD>
                    <TD>{row.requestedBy ?? "—"}</TD>
                    <TD>
                      <Badge tone={REQUEST_STATUS_TONES[row.status]}>
                        {t(REQUEST_STATUS_LABELS[row.status])}
                      </Badge>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          <Pagination page={page} pageCount={pageCountOf(total)} />
        </>
      )}
    </>
  );
}
