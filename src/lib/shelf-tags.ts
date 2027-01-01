/*
 * Shelf price tags: which products need one, and how a tag and an A4 page of
 * them are laid out. Pure, shared by the tags page, the settings preview and
 * the tests. From the client's sample page of 26 December 2026 (5 × 3 cm, 36 on
 * an A4 page, cut by hand).
 */

// ---------------------------------------------------------------------------
// Which products need a tag
// ---------------------------------------------------------------------------

/**
 * noPrice: nothing to print until a price is set. never: no tag printed in
 * this branch yet. changed: the last tag printed shows another price.
 */
export type TagStatus = "noPrice" | "never" | "changed" | "current";

/** A tag is compared by the price printed on it, so a price put back needs no new tag. */
export function tagStatus(price: number, printedPrice: number | null): TagStatus {
  if (price <= 0) return "noPrice";
  if (printedPrice === null) return "never";
  return printedPrice === price ? "current" : "changed";
}

/** The lists on the tags page. */
export const TAG_LISTS = ["ticked", "changed", "never", "all"] as const;
export type TagList = (typeof TAG_LISTS)[number];

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

export type TagSize = { widthMm: number; heightMm: number };
/** The size the layout was drawn for; other sizes scale it. */
export const DESIGN_TAG: TagSize = { widthMm: 50, heightMm: 30 };
export const MIN_TAG_MM: TagSize = { widthMm: 40, heightMm: 25 };
export const MAX_TAG_MM: TagSize = { widthMm: 100, heightMm: 70 };

export const tagScale = (size: TagSize) =>
  Math.min(size.widthMm / DESIGN_TAG.widthMm, size.heightMm / DESIGN_TAG.heightMm);

const A4 = { widthMm: 210, heightMm: 297 };
/** Room most printers cannot print on, and above the tags the scale line and ruler. */
const SIDE_MM = 4;
const TOP_MM = 15;
const BOTTOM_MM = 8;

/** How many tags of a size go on an A4 page, and where they start. */
export function sheetLayout(size: TagSize) {
  const columns = Math.floor((A4.widthMm - 2 * SIDE_MM) / size.widthMm);
  const rows = Math.floor((A4.heightMm - TOP_MM - BOTTOM_MM) / size.heightMm);
  return { columns, rows, perPage: columns * rows, leftMm: (A4.widthMm - columns * size.widthMm) / 2, topMm: TOP_MM };
}

export function pagesOf<T>(items: T[], perPage: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / perPage) }, (_, i) => items.slice(i * perPage, (i + 1) * perPage));
}

// ---------------------------------------------------------------------------
// What is on a tag
// ---------------------------------------------------------------------------

/** The price as the tag prints it: a small symbol and the amount, satang only when there are any. */
export function tagPrice(price: number, currency: string): { symbol: string; amount: string } {
  const digits = Number.isInteger(price) ? 0 : 2;
  const parts = new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).formatToParts(price);
  return {
    symbol: parts.find((p) => p.type === "currency")?.value ?? currency,
    amount: parts
      .filter((p) => p.type !== "currency" && p.type !== "literal")
      .map((p) => p.value)
      .join(""),
  };
}

/** "2026-12-26" -> "26/12/26", as on the sample. */
export const tagDate = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(2, 4)}`;

const PRICE_PT = 29;
/** Room for the price between the currency symbol and the unit, on the design size. */
const PRICE_ROOM_MM = 25.5;
const PT_MM = 25.4 / 72;

/** Type size of the price in pt: 29, or smaller so that a long price stays clear of the unit. */
export function pricePt(amount: string): number {
  // Widths in Sarabun ExtraBold: a digit is 0.55 em, a comma or point a quarter.
  const ems = [...amount].reduce((sum, c) => sum + (/\d/.test(c) ? 0.55 : 0.26), 0);
  return Math.min(PRICE_PT, Math.floor((PRICE_ROOM_MM / (ems * PT_MM)) * 2) / 2);
}

/** Type size of the name in pt: smaller for a long name, so it stays on two lines. */
export function namePt(name: string): number {
  // Thai vowels and tone marks above and below take no width.
  const length = [...name.replace(/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/g, "")].length;
  return length <= 44 ? 9.5 : length <= 50 ? 8.5 : 7.5;
}

/** Space left of the bars, and at least right of them: the quiet zone a scanner needs. */
export const BARCODE_SIDE_MM = 3.3;
/** One dot of a 203 dpi label printer. */
const DOT_MM = 0.125;

/**
 * Width of the narrowest bar in mm, or null when the code is too long for the
 * tag to be readable (only its number is printed then). On paper 0.3 mm as on
 * the sample; on a label printer whole dots, or the bars come out uneven.
 */
export function barWidth(modules: number, size: TagSize, printer: "a4" | "sticker"): number | null {
  const room = size.widthMm - 2 * BARCODE_SIDE_MM;
  const scale = tagScale(size);
  if (printer === "a4") {
    const width = Math.min(0.3 * Math.max(scale, 0.85), room / modules);
    return width >= 0.19 ? width : null;
  }
  const dots = Math.min(Math.max(2, Math.floor(3 * scale)), Math.floor(room / modules / DOT_MM));
  return dots >= 2 ? dots * DOT_MM : null;
}
