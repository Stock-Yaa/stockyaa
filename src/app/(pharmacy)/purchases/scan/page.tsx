import { and, asc, eq } from "drizzle-orm";
import { ArrowLeft, KeyRound } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { categories, products, suppliers } from "@/db/schema";
import { getT } from "@/i18n/server";
import { canSwitchBranch } from "@/lib/active-branch";
import { AI_PROVIDER_INFO } from "@/lib/ai-providers";
import { getAiSettings } from "@/lib/ai-settings";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import { isDrugClass } from "@/lib/legal-class-labels";
import { pageTitle } from "@/lib/metadata";
import { BillScan } from "./bill-scan";

export const generateMetadata = pageTitle("billScan.title");

export default async function ScanBillPage() {
  const { user, pharmacy, branch, branches } = await requirePharmacy();
  const [t, db] = await Promise.all([getT(), getDb()]);

  const [ai, supplierOptions, productRows, categoryOptions] = await Promise.all([
    getAiSettings(db, pharmacy.id),
    db
      .select({ id: suppliers.id, name: suppliers.name, taxId: suppliers.taxId })
      .from(suppliers)
      .where(eq(suppliers.pharmacyId, pharmacy.id))
      .orderBy(asc(suppliers.name)),
    db
      .select({
        id: products.id,
        name: products.name,
        strength: products.strength,
        unit: products.unit,
        barcode: products.barcode,
        packSize: products.packSize,
        piecesPerUnit: products.piecesPerUnit,
        salePrice: products.salePrice,
        legalClass: products.legalClass,
      })
      .from(products)
      .where(and(eq(products.pharmacyId, pharmacy.id), eq(products.isActive, true)))
      .orderBy(asc(products.name)),
    db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.pharmacyId, pharmacy.id))
      .orderBy(asc(categories.name)),
  ]);

  return (
    <>
      <PageHeader
        title={t("billScan.title")}
        description={
          // The stock goes to the current branch; say which when there is a choice.
          branches.length > 1
            ? t("billScan.descriptionBranch", { branch: branch.name })
            : t("billScan.description")
        }
      >
        <Link href="/purchases" className={buttonClass({ variant: "outline" })}>
          <ArrowLeft />
          {t("common.back")}
        </Link>
      </PageHeader>

      {ai.hasKey ? (
        <BillScan
          suppliers={supplierOptions}
          products={productRows.map(({ legalClass, ...row }) => ({ ...row, isDrug: isDrugClass(legalClass) }))}
          categories={categoryOptions}
          vatRegistered={pharmacy.vatRegistered}
          expirySoonDays={pharmacy.expiryAlertDays}
          canEditClass={user.role === "admin"}
          today={todayInTimezone(pharmacy.timezone)}
          aiProvider={AI_PROVIDER_INFO[ai.provider].name}
        />
      ) : (
        <EmptyState
          icon={KeyRound}
          title={t("billScan.needsKey")}
          hint={canSwitchBranch(user) ? t("billScan.needsKeyAdmin") : t("billScan.needsKeyStaff")}
        >
          {canSwitchBranch(user) && (
            <Link href="/ai/settings" className={buttonClass()}>
              {t("nav.aiConfig")}
            </Link>
          )}
        </EmptyState>
      )}
    </>
  );
}
