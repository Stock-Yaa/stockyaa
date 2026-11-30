import { PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { createTranslator, getMessages } from "@/i18n/messages";
import { getLocale, getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { labelSize, licenseNumber, stickerWords } from "@/lib/label-layout";
import { pageTitle } from "@/lib/metadata";
import { licensedPharmacists } from "../../_labels/build";
import { BlankSheet } from "./blank-sheet";

export const generateMetadata = pageTitle("settings.labelBlankTitle");

/**
 * Blank labels printed in a batch, to write by hand: the pharmacy header and
 * the pharmacist are printed, the date is left blank. Not recorded: no medicine
 * is dispensed here (a blank label printed from a sale is).
 */
export default async function LabelBlankPage() {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, locale, db] = await Promise.all([getT(), getLocale(), getDb()]);
  const size = labelSize(pharmacy);
  const pharmacists = (await licensedPharmacists(db, pharmacy.id)).map((p) => ({
    ...p,
    license: licenseNumber(p.license),
  }));

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={t("settings.labelBlankTitle")}
          description={t("settings.labelBlankDescription", { width: size.widthMm, height: size.heightMm })}
        />
      </div>
      <BlankSheet
        pharmacy={{
          name: pharmacy.name,
          address: branch.address || pharmacy.address || "",
          phone: branch.phone || pharmacy.phone || "",
          logo: pharmacy.labelLogo,
        }}
        pharmacists={pharmacists}
        defaultPharmacistId={pharmacists.some((p) => p.id === user.id) ? user.id : ""}
        defaultLanguage={locale}
        size={size}
        words={{
          th: stickerWords(createTranslator(getMessages("th"))),
          en: stickerWords(createTranslator(getMessages("en"))),
        }}
      />
    </>
  );
}
