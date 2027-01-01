import { and, asc, count, eq, gt, ilike, isNotNull, isNull, ne, or } from "drizzle-orm";
import { Archive, ArchiveRestore, Pill, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { FilterSelect, Pagination, SearchInput } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { LEGAL_CLASSES, categories, products, shelfTagPrints, type LegalClass } from "@/db/schema";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { classHistories, countUnclassified, productFlags } from "@/lib/legal-class";
import { LEGAL_CLASS_LABEL, LEGAL_CLASS_TONE } from "@/lib/legal-class-labels";
import { BulkClassButton } from "./bulk-class";
import { ShelfTagsLink, TickAll, TickCount, TickProduct } from "./tick-products";
import { getT } from "@/i18n/server";
import { isManager } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { branchScope } from "@/lib/branches";
import { getFormat } from "@/lib/format-server";
import { PAGE_SIZE, likePattern, pageCountOf, parsePage } from "@/lib/pagination";
import { todayInTimezone } from "@/lib/dates";
import { pageTitle } from "@/lib/metadata";
import { priceFor } from "@/lib/pricing";
import { photosOf } from "@/lib/product-images";
import { tmtProductsByTpu } from "@/lib/drug-database";
import { getSellableStock } from "@/lib/stock";
import { deleteProduct, setProductActive } from "./actions";
import { CategoryManagerButton } from "./category-manager";
import { ProductFormButton } from "./product-form";
import { ProductThumb } from "@/components/product-thumb";

export const generateMetadata = pageTitle("products.title");

/** `?category=` value for products without a category. */
const UNCATEGORISED = "none";

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; category?: string; status?: string; tmt?: string; class?: string; page?: string }>;
}) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const t = await getT();
  const f = await getFormat(pharmacy);
  const { q, category, status, tmt, class: classParam, page: pageParam } = await searchParams;
  // Only known classes are accepted from the URL.
  const legalClass = LEGAL_CLASSES.find((c) => c === classParam) as LegalClass | undefined;
  const isAdmin = user.role === "admin";
  const today = todayInTimezone(pharmacy.timezone);
  const page = parsePage(pageParam);
  const db = await getDb();

  const [categoryRows, stock, unclassified, changedTags] = await Promise.all([
    db
      .select({
        id: categories.id,
        name: categories.name,
        productCount: count(products.id),
      })
      .from(categories)
      .leftJoin(
        products,
        and(eq(products.categoryId, categories.id), eq(products.pharmacyId, pharmacy.id)),
      )
      .where(eq(categories.pharmacyId, pharmacy.id))
      .groupBy(categories.id)
      .orderBy(asc(categories.name)),
    // Products are pharmacy-wide; the stock column is the current branch.
    getSellableStock(db, branchScope(branch), today),
    countUnclassified(db, pharmacy.id),
    // Shelf tags in this branch that show another price than today's.
    db
      .select({ count: count() })
      .from(shelfTagPrints)
      .innerJoin(products, and(eq(products.id, shelfTagPrints.productId), eq(products.pharmacyId, pharmacy.id)))
      .where(
        and(
          eq(shelfTagPrints.pharmacyId, pharmacy.id),
          eq(shelfTagPrints.branchId, branch.id),
          eq(products.isActive, true),
          gt(products.salePrice, 0),
          ne(products.salePrice, shelfTagPrints.price),
        ),
      ),
  ]);
  const categoryOptions = categoryRows.map(({ id, name }) => ({ id, name }));

  // Only ids of this pharmacy's categories are accepted from the URL.
  const selectedCategory = categoryRows.find((c) => c.id === category);
  const pattern = q ? likePattern(q) : null;
  const where = and(
    eq(products.pharmacyId, pharmacy.id),
    // Active products unless the filter says otherwise.
    status === "all" ? undefined : eq(products.isActive, status !== "archived"),
    category === UNCATEGORISED
      ? isNull(products.categoryId)
      : selectedCategory
        ? eq(products.categoryId, selectedCategory.id)
        : undefined,
    tmt === "linked" ? isNotNull(products.tpuId) : tmt === "unlinked" ? isNull(products.tpuId) : undefined,
    legalClass ? eq(products.legalClass, legalClass) : undefined,
    pattern
      ? or(
          ilike(products.name, pattern),
          ilike(products.genericName, pattern),
          ilike(products.barcode, pattern),
        )
      : undefined,
  );

  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(products).where(where),
    db
      .select({ product: products, categoryName: categories.name })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(where)
      .orderBy(asc(products.name), asc(products.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
  ]);
  const filtered = Boolean(q || category || status || tmt || legalClass);
  const pageIds = rows.map((r) => r.product.id);
  const [photos, tmtByTpu, histories, flags] = await Promise.all([
    photosOf(db, pharmacy.id, pageIds),
    tmtProductsByTpu(db, rows.flatMap((r) => (r.product.tpuId ? [r.product.tpuId] : []))),
    classHistories(db, pharmacy.id, pageIds),
    productFlags(db, pharmacy.id, pageIds, pharmacy.liquidDosageForms),
  ]);

  return (
    <>
      <PageHeader title={t("products.title")} description={t("products.description")}>
        <CategoryManagerButton categories={categoryRows} />
        <ProductFormButton categories={categoryOptions} canEditClass={isAdmin} today={today} />
      </PageHeader>

      <Toolbar>
        <SearchInput placeholder={t("products.searchPlaceholder")} />
        <FilterSelect
          param="category"
          aria-label={t("products.filterCategory")}
          options={[
            { value: "", label: t("products.allCategories") },
            ...categoryOptions.map((c) => ({ value: c.id, label: c.name })),
            { value: UNCATEGORISED, label: t("products.uncategorised") },
          ]}
        />
        <FilterSelect
          param="status"
          aria-label={t("products.filterStatus")}
          options={[
            { value: "", label: t("products.statusActive") },
            { value: "archived", label: t("products.statusArchived") },
            { value: "all", label: t("products.statusAll") },
          ]}
        />
        <FilterSelect
          param="tmt"
          aria-label={t("products.filterTmt")}
          options={[
            { value: "", label: t("products.tmtAll") },
            { value: "linked", label: t("products.tmtLinked") },
            { value: "unlinked", label: t("products.tmtUnlinked") },
          ]}
        />
        <FilterSelect
          param="class"
          aria-label={t("legalClass.filter")}
          options={[
            { value: "", label: t("legalClass.allClasses") },
            ...LEGAL_CLASSES.map((c) => ({ value: c, label: t(LEGAL_CLASS_LABEL[c]) })),
          ]}
        />
        {unclassified > 0 && legalClass !== "unclassified" && (
          <Link href="/products?class=unclassified" className={buttonClass({ variant: "outline" })}>
            {t("legalClass.notClassified", { count: f.number(unclassified) })}
          </Link>
        )}
        <Link href="/products/sale-limits" className={buttonClass({ variant: "outline" })}>
          {t("saleLimits.link")}
        </Link>
        <TickCount />
        <ShelfTagsLink changed={changedTags[0].count} />
        {isAdmin && rows.length > 0 && <BulkClassButton today={today} />}
      </Toolbar>

      {rows.length === 0 ? (
        <EmptyState
          icon={Pill}
          title={filtered ? t("common.noResults") : t("products.empty")}
          hint={filtered ? t("common.noResultsHint") : t("products.emptyHint")}
        />
      ) : (
        <>
          <Table>
            <THead>
              <tr>
                <TH className="w-10">
                  <TickAll productIds={pageIds} />
                </TH>
                <TH>{t("products.product")}</TH>
                <TH>{t("products.category")}</TH>
                <TH className="text-right">{t("products.salePrice")}</TH>
                <TH>{t("products.stock")}</TH>
                <TH>{t("common.status")}</TH>
                <TH className="text-right">{t("common.actions")}</TH>
              </tr>
            </THead>
            <TBody>
              {rows.map(({ product, categoryName }) => {
                const details = [product.genericName, product.strength, product.dosageForm]
                  .filter(Boolean)
                  .join(" · ");
                const sellable = stock.get(product.id) ?? 0;
                return (
                  <TR key={product.id}>
                    <TD>
                      <TickProduct productId={product.id} label={t("legalClass.select", { name: product.name })} />
                    </TD>
                    <TD>
                      <div className="flex items-center gap-3">
                        <ProductThumb photoId={photos.get(product.id)?.[0]?.id ?? null} label={t("products.noPhoto")} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{product.name}</span>
                            {product.requiresPrescription && (
                              <Badge tone="info" title={t("products.rxHint")}>
                                {t("products.rx")}
                              </Badge>
                            )}
                            {product.tpuId !== null && (
                              <Badge tone="muted" title={t("products.tmtBadgeHint", { tpu: product.tpuId })}>
                                {t("products.tmtBadge")}
                              </Badge>
                            )}
                          </div>
                          {details && (
                            <p className="mt-0.5 text-xs text-muted-foreground">{details}</p>
                          )}
                          <Badge tone={LEGAL_CLASS_TONE[product.legalClass]} className="mt-1 whitespace-normal">
                            {t(LEGAL_CLASS_LABEL[product.legalClass])}
                          </Badge>
                        </div>
                      </div>
                    </TD>
                    <TD>{categoryName ?? "—"}</TD>
                    <TD className="text-right tabular-nums">
                      {f.money(product.salePrice)}
                      {/* Its own price, or the pharmacy's rule for the level. */}
                      {(product.memberPrice !== null || product.memberDiscount || pharmacy.memberDiscount) && (
                        <p className="text-xs whitespace-nowrap text-muted-foreground">
                          {t("products.memberShort")} {f.money(priceFor(product, "member", pharmacy))}
                        </p>
                      )}
                      {(product.staffPrice !== null || product.staffDiscount || pharmacy.staffDiscount) && (
                        <p className="text-xs whitespace-nowrap text-muted-foreground">
                          {t("products.staffShort")} {f.money(priceFor(product, "staff", pharmacy))}
                        </p>
                      )}
                    </TD>
                    <TD>
                      <div className="flex items-center gap-2">
                        <span className="whitespace-nowrap tabular-nums">
                          {f.number(sellable)}{" "}
                          <span className="text-muted-foreground">{product.unit}</span>
                        </span>
                        {sellable === 0 ? (
                          <Badge tone="danger">{t("products.outOfStock")}</Badge>
                        ) : (
                          sellable <= product.reorderLevel && (
                            <Badge tone="warning">{t("products.lowStock")}</Badge>
                          )
                        )}
                      </div>
                    </TD>
                    <TD>
                      {product.isActive ? (
                        <Badge tone="success">{t("products.statusActive")}</Badge>
                      ) : (
                        <Badge tone="muted">{t("products.statusArchived")}</Badge>
                      )}
                    </TD>
                    <TD>
                      <div className="flex justify-end gap-1">
                        <ProductFormButton
                          product={product}
                          categories={categoryOptions}
                          photos={photos.get(product.id) ?? []}
                          tmt={product.tpuId ? (tmtByTpu.get(product.tpuId) ?? null) : null}
                          legal={{
                            history: histories.get(product.id) ?? [],
                            flags: flags.get(product.id) ?? { flags: [], automatic: {}, overrides: {} },
                            hasTmt: product.tpuId !== null,
                          }}
                          canEditClass={isAdmin}
                          canEditPrices={isManager(user)}
                          today={today}
                        />
                        {product.isActive ? (
                          <ConfirmButton
                            action={setProductActive.bind(null, product.id, false)}
                            title={t("products.archiveTitle")}
                            body={t("products.archiveBody")}
                            confirmLabel={t("products.archive")}
                            destructive={false}
                            variant="ghost"
                            size="icon"
                            aria-label={t("products.archive")}
                          >
                            <Archive />
                          </ConfirmButton>
                        ) : (
                          <ConfirmButton
                            action={setProductActive.bind(null, product.id, true)}
                            title={t("products.restoreTitle")}
                            body={t("products.restoreBody")}
                            confirmLabel={t("products.restore")}
                            destructive={false}
                            variant="ghost"
                            size="icon"
                            aria-label={t("products.restore")}
                          >
                            <ArchiveRestore />
                          </ConfirmButton>
                        )}
                        <ConfirmButton
                          action={deleteProduct.bind(null, product.id)}
                          title={t("products.deleteTitle")}
                          body={t("products.deleteBody")}
                          variant="ghost"
                          size="icon"
                          aria-label={t("common.delete")}
                        >
                          <Trash2 />
                        </ConfirmButton>
                      </div>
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
