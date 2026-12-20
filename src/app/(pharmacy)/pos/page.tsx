import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, customers, products, users } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { branchScope, worksInBranch } from "@/lib/branches";
import { getDrawerState, payoutCategories } from "@/lib/cash-drawer";
import { mainPhotos } from "@/lib/product-images";
import { addDays, todayInTimezone, zonedDayStart } from "@/lib/dates";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { getNextExpiry, getSellableStock, stockElsewhere } from "@/lib/stock";
import { dutyState, isPharmacist } from "@/lib/pharmacist-duty";
import { limitFormOf, productFlags } from "@/lib/legal-class";
import { activeLimitRules } from "@/lib/sale-limit-rules";
import { LIMIT_FLAGS } from "@/lib/sale-limits";
import { clockPeople } from "@/lib/time-clock";
import { PinClockButton } from "../staff/time/time-forms";
import { DrawerBar } from "./drawer-bar";
import { PosTerminal } from "./pos-terminal";

export const generateMetadata = pageTitle("pos.title");

export default async function PosPage() {
  const { pharmacy, branch } = await requirePharmacy();
  const scope = branchScope(branch);
  const [db, t, f] = await Promise.all([getDb(), getT(), getFormat(pharmacy)]);
  const today = todayInTimezone(pharmacy.timezone);

  const [productRows, stock, nextExpiry, customerRows, categoryRows, drawer, managers, photos] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        genericName: products.genericName,
        strength: products.strength,
        barcode: products.barcode,
        unit: products.unit,
        salePrice: products.salePrice,
        memberPrice: products.memberPrice,
        staffPrice: products.staffPrice,
        memberDiscount: products.memberDiscount,
        staffDiscount: products.staffDiscount,
        requiresPrescription: products.requiresPrescription,
        legalClass: products.legalClass,
        piecesPerUnit: products.piecesPerUnit,
        packVolumeMl: products.packVolumeMl,
        categoryId: products.categoryId,
      })
      .from(products)
      .where(and(eq(products.pharmacyId, pharmacy.id), eq(products.isActive, true)))
      .orderBy(asc(products.name)),
    getSellableStock(db, scope, today),
    getNextExpiry(db, scope, today),
    db
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phone,
        priceLevel: customers.priceLevel,
        taxIdType: customers.taxIdType,
        taxId: customers.taxId,
        taxBranch: customers.taxBranch,
        address: customers.address,
      })
      .from(customers)
      .where(eq(customers.pharmacyId, pharmacy.id))
      .orderBy(asc(customers.name)),
    db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.pharmacyId, pharmacy.id))
      .orderBy(asc(categories.name)),
    getDrawerState(db, branch, t("cashDrawer.defaultDrawerName")),
    // Managers who can approve a large pay-out with their PIN.
    db
      .select({ id: users.id, name: users.name, hasPin: sql<boolean>`${users.pinHash} is not null` })
      .from(users)
      .where(
        and(
          eq(users.pharmacyId, pharmacy.id),
          eq(users.isActive, true),
          inArray(users.role, ["admin", "manager"]),
          worksInBranch(branch.id),
        ),
      )
      .orderBy(asc(users.name)),
    mainPhotos(db, pharmacy.id),
  ]);

  // Sold out here: which other branches have some (quantities only).
  const elsewhere = await stockElsewhere(
    db,
    pharmacy.id,
    branch.id,
    today,
    productRows.filter((p) => (stock.get(p.id) ?? 0) <= 0).map((p) => p.id),
  );

  // Batches expiring on or before this day get the "expiring soon" badge.
  const soon = addDays(today, pharmacy.expiryAlertDays);
  // Cash goes into this till's drawer session; none while it is closed or being counted.
  const cashShiftId =
    drawer.shift && drawer.shift.countAttempts.length === 0 ? drawer.shift.id : null;

  // Expense categories a pay-out can be booked under.
  const payoutCats = await payoutCategories(db, pharmacy.id, [
    t("cashDrawer.payOut_supplies"),
    t("cashDrawer.payOut_transport"),
    t("cashDrawer.payOut_cleaning"),
    t("cashDrawer.payOut_other"),
  ]);

  // Clock in / out at the till with a PIN (Module 4 time clock).
  const clock = await clockPeople(db, pharmacy.id, branch, today);
  const duty = await dutyState(db, pharmacy, branch.id);
  // ข.ย.11 lines need the buyer's name: the till needs each product's flag.
  const flags = await productFlags(
    db,
    pharmacy.id,
    productRows.map((p) => p.id),
    pharmacy.liquidDosageForms,
  );
  // Pharmacists who may allow a specially controlled drug without a prescription.
  const rxPharmacists = (
    await db
      .select({
        id: users.id,
        name: users.name,
        pharmacistLicense: users.pharmacistLicense,
        hasPin: sql<boolean>`${users.pinHash} is not null`,
      })
      .from(users)
      .where(
        and(
          eq(users.pharmacyId, pharmacy.id),
          eq(users.isActive, true),
          worksInBranch(branch.id),
        ),
      )
      .orderBy(asc(users.name))
  )
    .filter(isPharmacist)
    .map(({ id, name, hasPin }) => ({ id, name, hasPin }));
  const todayStart = zonedDayStart(today, pharmacy.timezone);
  // The legal sale limits: the till warns while the cart is built (the server checks again).
  const limitRules = await activeLimitRules(db);

  return (
    <>
    <div className="mb-2 flex justify-end">
      <PinClockButton
        people={clock.map((p) => ({
          key: p.key,
          name: p.name,
          hasPin: p.hasPin,
          inSince: p.inSince && p.inSince >= todayStart ? p.inSince.toISOString() : null,
        }))}
      />
    </div>
    <DrawerBar
      state={drawer}
      managers={managers}
      categories={payoutCats}
      approvalLimit={pharmacy.payoutApprovalLimit}
      t={t}
      f={f}
    />
    <PosTerminal
      cashShiftId={cashShiftId}
      duty={duty}
      rxPharmacists={rxPharmacists}
      limitRules={limitRules}
      products={productRows.map((p) => {
        const expiry = nextExpiry.get(p.id) ?? null;
        return {
          ...p,
          ky11: flags.get(p.id)?.flags.includes("ky11") ?? false,
          limitFlags: (flags.get(p.id)?.flags ?? []).filter((flag) => LIMIT_FLAGS.includes(flag)),
          limitForm: limitFormOf(flags.get(p.id)?.dosageForm, p.packVolumeMl, pharmacy.liquidDosageForms),
          stock: stock.get(p.id) ?? 0,
          elsewhere: elsewhere.get(p.id) ?? [],
          photoId: photos.get(p.id) ?? null,
          nextExpiry: expiry,
          expiresSoon: expiry !== null && expiry <= soon,
        };
      })}
      customers={customerRows}
      categories={categoryRows}
    />
    </>
  );
}
