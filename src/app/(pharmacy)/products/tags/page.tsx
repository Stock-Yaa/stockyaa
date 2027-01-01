import { and, asc, eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { categories, products, shelfTagPrints } from "@/db/schema";
import { createTranslator, getMessages } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { branchScope } from "@/lib/branches";
import { todayInTimezone } from "@/lib/dates";
import { pageTitle } from "@/lib/metadata";
import { TAG_LISTS } from "@/lib/shelf-tags";
import { getSellableStock } from "@/lib/stock";
import { perUnitLines } from "@/lib/units";
import { TagsWorkspace } from "./tags-workspace";

export const generateMetadata = pageTitle("shelfTags.title");

/**
 * Shelf price tags of the current branch: which products need one, and
 * printing them on A4 or stickers. Every role: staff change the tags.
 */
export default async function ShelfTagsPage({ searchParams }: { searchParams: Promise<{ list?: string }> }) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, db, { list }] = await Promise.all([getT(), getDb(), searchParams]);
  const today = todayInTimezone(pharmacy.timezone);

  const [rows, categoryRows, stock] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        unit: products.unit,
        barcode: products.barcode,
        price: products.salePrice,
        categoryId: products.categoryId,
        printedPrice: shelfTagPrints.price,
        printedAt: shelfTagPrints.printedAt,
      })
      .from(products)
      // Prices are the pharmacy's, tags are on one branch's shelves.
      .leftJoin(
        shelfTagPrints,
        and(
          eq(shelfTagPrints.productId, products.id),
          eq(shelfTagPrints.pharmacyId, pharmacy.id),
          eq(shelfTagPrints.branchId, branch.id),
        ),
      )
      .where(and(eq(products.pharmacyId, pharmacy.id), eq(products.isActive, true)))
      .orderBy(asc(products.name), asc(products.id)),
    db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.pharmacyId, pharmacy.id))
      .orderBy(asc(categories.name)),
    getSellableStock(db, branchScope(branch), today),
  ]);

  // A tag is in both languages whatever language the screen is in.
  const [th, en] = [createTranslator(getMessages("th")), createTranslator(getMessages("en"))];
  const units = [...new Set(rows.map((r) => r.unit))];

  return (
    <>
      <PageHeader title={t("shelfTags.title")} description={t("shelfTags.description", { branch: branch.name })}>
        <Link href="/products" className={buttonClass({ variant: "outline" })}>
          <ArrowLeft />
          {t("shelfTags.back")}
        </Link>
      </PageHeader>
      <TagsWorkspace
        // Another branch has its own tags: start over.
        key={branch.id}
        products={rows.map((r) => ({ ...r, inStock: (stock.get(r.id) ?? 0) > 0 }))}
        categories={categoryRows}
        unitLines={Object.fromEntries(units.map((unit) => [unit, perUnitLines(unit, th, en)]))}
        size={{ widthMm: pharmacy.shelfTagWidthMm, heightMm: pharmacy.shelfTagHeightMm }}
        today={today}
        initialList={TAG_LISTS.find((l) => l === list) ?? "changed"}
        scaleLines={[en("shelfTags.sheetScale"), th("shelfTags.sheetScale")]}
        canChangeSize={user.role === "admin"}
      />
    </>
  );
}
