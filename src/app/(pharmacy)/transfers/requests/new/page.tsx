import { and, asc, eq } from "drizzle-orm";
import { ArrowLeft, Store } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { products } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { requireBranchFeatures } from "@/lib/branch-features";
import { listBranches } from "@/lib/branches";
import { todayInTimezone } from "@/lib/dates";
import { pageTitle } from "@/lib/metadata";
import { stockPerBranch } from "@/lib/stock";
import { RequestForm } from "../request-form";

export const generateMetadata = pageTitle("stockRequests.new");

/**
 * Ask another branch for stock. `?product=` fills in the first product; the
 * branch that has most of it is suggested.
 */
export default async function NewRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ product?: string }>;
}) {
  const { pharmacy, branch } = await requirePharmacy();
  const [t, db, params] = await Promise.all([getT(), getDb(), searchParams]);
  await requireBranchFeatures(db, pharmacy);

  const [allBranches, stock, productRows] = await Promise.all([
    listBranches(db, pharmacy.id),
    stockPerBranch(db, pharmacy.id, todayInTimezone(pharmacy.timezone)),
    db
      .select({
        id: products.id,
        name: products.name,
        strength: products.strength,
        unit: products.unit,
      })
      .from(products)
      .where(and(eq(products.pharmacyId, pharmacy.id), eq(products.isActive, true)))
      .orderBy(asc(products.name)),
  ]);
  const others = allBranches
    .filter((b) => b.isActive && b.id !== branch.id)
    .map((b) => ({ id: b.id, name: b.name }));

  const product = productRows.find((p) => p.id === params.product);
  const unitsIn = (branchId: string) =>
    product ? (stock.get(product.id)?.get(branchId) ?? 0) : 0;
  const suggested =
    product || others.length === 1
      ? [...others].sort((a, b) => unitsIn(b.id) - unitsIn(a.id))[0]
      : undefined;

  return (
    <>
      <PageHeader
        title={t("stockRequests.new")}
        description={t("stockRequests.newDescription", { branch: branch.name })}
      >
        <Link href="/transfers/requests" className={buttonClass({ variant: "outline" })}>
          <ArrowLeft />
          {t("common.back")}
        </Link>
      </PageHeader>

      {others.length === 0 ? (
        <EmptyState
          icon={Store}
          title={t("stockRequests.noOtherBranch")}
          hint={t("transfers.noOtherBranchHint")}
        />
      ) : (
        <RequestForm
          branches={others}
          products={productRows.map((p) => ({
            id: p.id,
            label: [p.name, p.strength].filter(Boolean).join(" "),
            unit: p.unit,
            stock: Object.fromEntries(stock.get(p.id) ?? []),
          }))}
          initialBranchId={suggested?.id ?? ""}
          initialProductId={product?.id ?? ""}
        />
      )}
    </>
  );
}
