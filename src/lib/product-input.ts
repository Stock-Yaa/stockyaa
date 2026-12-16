import { z } from "zod";
import {
  checkbox,
  nonNegativeInt,
  nonNegativeNumber,
  optionalDate,
  optionalId,
  optionalText,
  requiredText,
} from "./validation";

/*
 * Validation for product fields, shared by the product form and bulk import.
 * Error messages are translation keys.
 */

// Upper bounds that keep values inside the numeric(12,2) and integer columns.
const MAX_MONEY = 999_999_999;
const MAX_QUANTITY = 1_000_000;

const blankTo = (fallback: number | null) => (v: unknown) =>
  v == null || (typeof v === "string" && v.trim() === "") ? fallback : v;

const percent = nonNegativeNumber.refine((v) => v <= 100, "settings.percentRange");
const money = nonNegativeNumber.refine((v) => v <= MAX_MONEY, "products.numberTooLarge");
const wholeNumber = nonNegativeInt.refine(
  (v) => v <= MAX_QUANTITY,
  "products.numberTooLarge",
);

/** Product columns plus an optional opening batch (new products only). */
export const productFields = {
  name: requiredText(),
  genericName: optionalText(200),
  manufacturer: optionalText(200),
  dosageForm: optionalText(100),
  strength: optionalText(100),
  barcode: optionalText(100),
  unit: optionalText(30),
  salePrice: money,
  // A fixed price or a percent off the regular price; blank = the pharmacy's
  // rule, or the regular price.
  memberPrice: z.preprocess(blankTo(null), money.nullable()),
  staffPrice: z.preprocess(blankTo(null), money.nullable()),
  memberDiscount: z.preprocess(blankTo(null), percent.nullable()),
  staffDiscount: z.preprocess(blankTo(null), percent.nullable()),
  costPrice: z.preprocess(blankTo(0), money),
  reorderLevel: z.preprocess(blankTo(0), wholeNumber),
  requiresPrescription: checkbox,
  openingQuantity: z.preprocess(blankTo(0), wholeNumber),
  openingBatchNumber: optionalText(100),
  openingExpiryDate: optionalDate,
};

export const productSchema = z.object({
  id: optionalId,
  categoryId: optionalId,
  ...productFields,
  // Pack size as on the box ("10's", "60 ml"), for the ข.ย.10 / 11 sheet header.
  packSize: optionalText(50),
  // For the legal sale limits: tablets, capsules or bottles per unit sold
  // (blank = 1), and one bottle's size in ml.
  piecesPerUnit: z.preprocess(
    blankTo(null),
    nonNegativeInt.refine((v) => v >= 1 && v <= 10_000, "products.wholeNumberOne").nullable(),
  ),
  packVolumeMl: z.preprocess(
    blankTo(null),
    nonNegativeNumber.refine((v) => v > 0 && v <= 100_000, "products.numberTooLarge").nullable(),
  ),
  // TMT trade product code, picked from the drug database; blank = none.
  tpuId: z.preprocess(
    blankTo(null),
    nonNegativeInt.refine((v) => v > 0 && v <= 2_147_483_647, "products.tmtNotFound").nullable(),
  ),
});
