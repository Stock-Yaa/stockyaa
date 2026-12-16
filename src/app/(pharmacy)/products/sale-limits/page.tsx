import { and, asc, eq } from "drizzle-orm";
import { ArrowLeft, CircleCheck, Scale } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FilterSelect } from "@/components/ui/list-controls";
import { EmptyState, PageHeader, Toolbar } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { products } from "@/db/schema";
import { getLocale, getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { getFormat } from "@/lib/format-server";
import { limitFormOf, productFlags } from "@/lib/legal-class";
import { FLAG_LABEL } from "@/lib/legal-class-labels";
import { pageTitle } from "@/lib/metadata";
import { FORM_GROUP_LABEL, describeLimit } from "@/lib/sale-limit-labels";
import { activeLimitRules } from "@/lib/sale-limit-rules";
import { LIMIT_FLAGS, limitMessage, ruleCovers, type LimitLine } from "@/lib/sale-limits";

export const generateMetadata = pageTitle("saleLimits.title");

/**
 * The pharmacy's products that carry a legal sale limit, with the details the
 * till needs to count them (tablets per unit, bottle size, solid or liquid),
 * and the limits in force.
 */
export default async function SaleLimitsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const { pharmacy } = await requirePharmacy();
  const [t, locale, f, db] = await Promise.all([getT(), getLocale(), getFormat(pharmacy), getDb()]);
  const { show } = await searchParams;
  const missingOnly = show === "missing";

  const [rules, productRows] = await Promise.all([
    activeLimitRules(db),
    db
      .select({
        id: products.id,
        name: products.name,
        strength: products.strength,
        piecesPerUnit: products.piecesPerUnit,
        packVolumeMl: products.packVolumeMl,
      })
      .from(products)
      .where(and(eq(products.pharmacyId, pharmacy.id), eq(products.isActive, true)))
      .orderBy(asc(products.name)),
  ]);
  const flags = await productFlags(
    db,
    pharmacy.id,
    productRows.map((p) => p.id),
    pharmacy.liquidDosageForms,
  );

  const limited = productRows.flatMap((product) => {
    const entry = flags.get(product.id);
    const limitFlags = (entry?.flags ?? []).filter((flag) => LIMIT_FLAGS.includes(flag));
    if (limitFlags.length === 0) return [];
    const form = limitFormOf(entry?.dosageForm, product.packVolumeMl, pharmacy.liquidDosageForms);
    const line: LimitLine = {
      productId: product.id,
      quantity: 1,
      flags: limitFlags,
      form,
      piecesPerUnit: product.piecesPerUnit,
      packVolumeMl: product.packVolumeMl,
    };
    // The bottle size counts when a rule with an ml limit covers the product.
    const volumeMissing =
      !product.packVolumeMl && rules.some((rule) => rule.maxVolumeMl !== null && ruleCovers(rule, line));
    const formMissing = form === null;
    return [{ ...product, limitFlags, form, dosageForm: entry?.dosageForm ?? null, volumeMissing, formMissing }];
  });
  const shown = missingOnly ? limited.filter((p) => p.volumeMissing || p.formMissing) : limited;

  return (
    <>
      <PageHeader title={t("saleLimits.title")} description={t("saleLimits.description")}>
        <Link href="/products" className={buttonClass({ variant: "outline" })}>
          <ArrowLeft />
          {t("common.back")}
        </Link>
      </PageHeader>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>{t("saleLimits.rulesTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">{t("saleLimits.rulesHint")}</p>
          {rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("saleLimits.noRules")}</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {rules.map((rule) => (
                <li key={rule.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:gap-4">
                  <span className="font-medium sm:w-64 sm:shrink-0">
                    {t(FLAG_LABEL[rule.flag])}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {t(FORM_GROUP_LABEL[rule.formGroup])}
                    </span>
                  </span>
                  <span className="sm:w-72 sm:shrink-0">{describeLimit(rule, t, f.number)}</span>
                  <span className="text-muted-foreground">{limitMessage(rule, locale)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Toolbar>
        <FilterSelect
          param="show"
          aria-label={t("saleLimits.filterMissing")}
          options={[
            { value: "", label: t("saleLimits.filterAll") },
            { value: "missing", label: t("saleLimits.filterMissing") },
          ]}
        />
      </Toolbar>

      {shown.length === 0 ? (
        missingOnly && limited.length > 0 ? (
          <EmptyState icon={CircleCheck} title={t("saleLimits.emptyMissing")} />
        ) : (
          <EmptyState icon={Scale} title={t("saleLimits.empty")} hint={t("saleLimits.emptyHint")} />
        )
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>{t("saleLimits.productsTitle")}</TH>
              <TH>{t("saleLimits.colLimits")}</TH>
              <TH>{t("saleLimits.colForm")}</TH>
              <TH className="text-right">{t("saleLimits.colPieces")}</TH>
              <TH className="text-right">{t("saleLimits.colVolume")}</TH>
            </tr>
          </THead>
          <TBody>
            {shown.map((product) => (
              <TR key={product.id} data-limited-product={product.name}>
                <TD>
                  <Link
                    href={`/products?q=${encodeURIComponent(product.name)}`}
                    className="font-medium hover:underline"
                  >
                    {product.name}
                  </Link>
                  {product.strength && <span className="text-muted-foreground"> {product.strength}</span>}
                  {product.dosageForm && <p className="text-xs text-muted-foreground">{product.dosageForm}</p>}
                </TD>
                <TD>
                  <div className="flex flex-wrap gap-1">
                    {product.limitFlags.map((flag) => (
                      <Badge key={flag} tone="warning">
                        {t(FLAG_LABEL[flag])}
                      </Badge>
                    ))}
                  </div>
                </TD>
                <TD>
                  {product.form === "solid" ? (
                    t("saleLimits.formSolid")
                  ) : product.form === "liquid" ? (
                    t("saleLimits.formLiquid")
                  ) : (
                    <span title={t("saleLimits.formUnknownHint")}>
                      <Badge tone="danger">{t("saleLimits.formMissingBadge")}</Badge>
                    </span>
                  )}
                </TD>
                <TD className="text-right tabular-nums">{f.number(product.piecesPerUnit ?? 1)}</TD>
                <TD className="text-right tabular-nums">
                  {product.packVolumeMl ? (
                    `${f.number(product.packVolumeMl)} ml`
                  ) : product.volumeMissing ? (
                    <Badge tone="danger">{t("saleLimits.volumeMissingBadge")}</Badge>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}
