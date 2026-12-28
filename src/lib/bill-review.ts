import {
  barcodesOf,
  canRemember,
  createMatcher,
  guessPack,
  itemKey,
  sameItem,
  unitKey,
  type MatchProduct,
} from "./bill-match";
import {
  invoiceKey,
  isFreeRow,
  lineAmount,
  parsePrintedDate,
  unitCost,
  type BillLine,
  type BillTotals,
  type PageProblem,
} from "./bill-read";
import { round2 } from "./utils";

/*
 * The rows of the bill review screen: what was read, the product each row
 * became, and the purchase items they turn into. Pure and client-safe.
 */

export type ReviewLot = { key: number; quantity: string; batchNumber: string; expiryDate: string };

/** A row as read, together with the row of free goods that belongs to it. */
export type ReadLine = BillLine & {
  gift?: { quantity: number; lot: string | null; expiry: string | null };
};

export type ReviewLine = {
  key: number;
  /** As read off the photo; shown so people can compare it with the paper. */
  read: ReadLine;
  /** Where the product came from. "chosen": a person picked it. */
  source: "remembered" | "likely" | "check" | "chosen" | "none";
  suggested: string[];
  /** Rows left out are not received (e.g. shopping bags). */
  included: boolean;
  /**
   * A person compared the row with the paper: product, pack size, quantity, lot
   * and expiry. Never set by the app, however sure a match is: what the AI read
   * goes into stock and the drug registers.
   */
  confirmed: boolean;
  packSure: boolean;
  productId: string;
  factor: string;
  // Editable copies of the numbers read.
  quantity: string;
  free: string;
  amount: string;
  /** One lot takes the whole quantity; with more, each has its own. */
  lots: ReviewLot[];
};

export type ReviewProduct = MatchProduct & { barcode: string | null; salePrice: number; isDrug: boolean };
export type Remembered = { itemKey: string; unitKey: string; productId: string; factor: number };

/**
 * How many of our units one on the bill is. When the names leave it open, a
 * box that would cost more than our selling price is taken as the next pack
 * size the name allows; a person still checks it.
 */
function packOf(read: BillLine, product: ReviewProduct) {
  const pack = guessPack(read.name, read.unit ?? "", product);
  const amount = lineAmount(read);
  if (amount === null || !read.quantity) return pack;
  const price = amount / read.quantity;
  const isOdd = (factor: number) => oddCost(price / factor, product.salePrice) !== null;
  // However clear the names are, a cost that cannot be right needs a look.
  if (pack.sure) return { ...pack, sure: !isOdd(pack.factor) };
  const fits = [pack.factor, ...(pack.options ?? [])].find((factor) => !isOdd(factor));
  return { ...pack, factor: fits ?? pack.factor };
}

const asText = (value: number | null) => (value === null ? "" : String(value));

/** The pharmacy's products prepared for matching; make it once, it takes a moment for a long list. */
export type Catalog = {
  matcher: ReturnType<typeof createMatcher>;
  byId: Map<string, ReviewProduct>;
  byBarcode: Map<string, ReviewProduct>;
};

export function createCatalog(products: ReviewProduct[]): Catalog {
  return {
    matcher: createMatcher(products),
    byId: new Map(products.map((p) => [p.id, p])),
    byBarcode: new Map(products.flatMap((p) => (p.barcode ? [[p.barcode, p] as const] : []))),
  };
}

export type Match = Pick<ReviewLine, "source" | "suggested" | "productId" | "factor" | "packSure">;

/**
 * Puts each row of free goods with the paid row of the same item above it, as
 * they are one delivery: one product to choose, and one cost over all of it.
 * Often only one of the two rows has the lot written on it. A free row without
 * a paid one stays a row of its own.
 */
export function joinFreeRows(lines: BillLine[]): ReadLine[] {
  const out: ReadLine[] = [];
  for (const line of lines) {
    if (!isFreeRow(line)) {
      out.push(line);
      continue;
    }
    const quantity = (line.quantity ?? 0) + (line.free_quantity ?? 0);
    const at = out.findLastIndex(
      (paid) =>
        !paid.gift &&
        (paid.quantity ?? 0) > 0 &&
        (lineAmount(paid) ?? 0) > 0 &&
        sameItem(line, paid) &&
        (!line.unit || unitKey(line.unit) === unitKey(paid.unit)),
    );
    if (at < 0) {
      out.push({ ...line, quantity: 0, free_quantity: quantity, amount: 0 });
      continue;
    }
    const paid = out[at];
    const lot = paid.lot || paid.expiry ? paid : line;
    out[at] = {
      ...paid,
      free_quantity: (paid.free_quantity ?? 0) + quantity,
      lot: lot.lot,
      expiry: lot.expiry,
      handwritten: paid.handwritten || line.handwritten,
      unclear: paid.unclear || line.unclear,
      gift: { quantity, lot: line.lot, expiry: line.expiry },
    };
  }
  return out;
}

/** The product a row most likely is: as on an earlier bill, by barcode, or by name. */
function matchOf(read: ReadLine, catalog: Catalog, remembered: Remembered[]): Match {
  const { matcher, byId, byBarcode } = catalog;
  const candidates = matcher.candidates(read.name);
  const suggested = candidates.map((c) => c.productId);

  const known = remembered.find(
    (r) => r.itemKey === itemKey(read) && r.unitKey === unitKey(read.unit) && byId.has(r.productId),
  );
  if (known) {
    return {
      source: "remembered",
      suggested,
      productId: known.productId,
      factor: String(known.factor),
      packSure: true,
    };
  }

  const scanned = barcodesOf(read)
    .map((barcode) => byBarcode.get(barcode))
    .find((product) => product !== undefined);
  const best = scanned ? { productId: scanned.id, level: "likely" as const } : candidates[0];
  // Another strength or size is only offered in the list, never filled in.
  if (!best || best.level === "other") {
    return { source: "none", suggested, productId: "", factor: "1", packSure: false };
  }
  const pack = packOf(read, byId.get(best.productId)!);
  return {
    source: best.level,
    suggested,
    productId: best.productId,
    factor: String(pack.factor),
    packSure: pack.sure,
  };
}

function reviewLine(read: ReadLine, key: number, match: Match, today: string): ReviewLine {
  return {
    key,
    read,
    ...match,
    included: true,
    confirmed: false,
    quantity: asText(read.quantity),
    free: asText(read.free_quantity || null),
    amount: asText(lineAmount(read)),
    lots: lotsOf(read, Number(match.factor), today),
  };
}

/** One lot for everything, or two when the free goods came with a lot of their own. */
function lotsOf(read: ReadLine, factor: number, today: string): ReviewLot[] {
  const lotOf = (from: { lot: string | null; expiry: string | null }) => ({
    batchNumber: from.lot?.trim() ?? "",
    expiryDate: parsePrintedDate(from.expiry, today) ?? "",
  });
  const paid = lotOf(read);
  const free = read.gift && lotOf(read.gift);
  const differs =
    free &&
    ((free.batchNumber && free.batchNumber !== paid.batchNumber) ||
      (free.expiryDate && free.expiryDate !== paid.expiryDate));
  if (!read.gift || !free || !differs) return [{ key: 0, quantity: "", ...paid }];
  const all = (read.quantity ?? 0) + (read.free_quantity ?? 0);
  return [
    { key: 0, quantity: String((all - read.gift.quantity) * factor), ...paid },
    { key: 1, quantity: String(read.gift.quantity * factor), ...free },
  ];
}

/** Builds the rows of a bill, matching each to a product. */
export function buildReview(
  lines: BillLine[],
  products: ReviewProduct[],
  remembered: Remembered[],
  today: string,
): ReviewLine[] {
  const catalog = createCatalog(products);
  return joinFreeRows(lines).map((read, key) => reviewLine(read, key, matchOf(read, catalog, remembered), today));
}

/** The same without blocking the screen: other work runs between rows. */
export async function buildReviewInSteps(
  lines: BillLine[],
  catalog: Catalog,
  remembered: Remembered[],
  today: string,
): Promise<ReviewLine[]> {
  const out: ReviewLine[] = [];
  for (const [key, read] of joinFreeRows(lines).entries()) {
    out.push(reviewLine(read, key, matchOf(read, catalog, remembered), today));
    await pause();
  }
  return out;
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve));

/** Matches rows again, for another supplier's names and codes; other work runs between rows. */
export async function matchInSteps(
  lines: ReadLine[],
  catalog: Catalog,
  remembered: Remembered[],
): Promise<Match[]> {
  const out: Match[] = [];
  for (const read of lines) {
    out.push(matchOf(read, catalog, remembered));
    await pause();
  }
  return out;
}

/**
 * Applies a new match after another supplier was chosen. Numbers, lots and
 * dates people typed stay. So does a product a person picked or ticked, unless
 * it came from the memory of the supplier that turned out to be wrong.
 */
export function rematchLine(line: ReviewLine, match: Match): ReviewLine {
  if (line.source === "chosen" || (line.confirmed && line.source !== "remembered")) return line;
  const same = match.productId === line.productId && match.factor === line.factor;
  return { ...line, ...match, confirmed: line.confirmed && same };
}

/** Sets the product a person picked, with a fresh guess at the pack size. */
export function chooseProduct(line: ReviewLine, product: ReviewProduct): ReviewLine {
  const pack = packOf(line.read, product);
  return {
    ...line,
    source: "chosen",
    productId: product.id,
    factor: String(pack.factor),
    packSure: pack.sure,
    confirmed: false,
  };
}

const count = (value: string): number => (value.trim() === "" ? 0 : Number(value));

/** Paid and free units of ours that a row brings in; null when they are not whole numbers. */
export function unitsOf(line: ReviewLine): { paid: number; free: number } | null {
  const factor = Number(line.factor);
  const paid = count(line.quantity) * factor;
  const free = count(line.free) * factor;
  const whole = (n: number) => Number.isInteger(Math.round(n * 1000) / 1000) && n >= 0;
  if (!Number.isInteger(factor) || factor < 1 || !whole(paid) || !whole(free) || paid + free < 1) return null;
  return { paid: Math.round(paid), free: Math.round(free) };
}

/**
 * Cost of one of our units, free ones included, or null while the row's numbers
 * are incomplete. By the row alone: see costsOf for free goods in another row.
 */
export function costOf(line: ReviewLine, costRate: number): number | null {
  const units = unitsOf(line);
  const amount = Number(line.amount);
  if (!units || line.amount.trim() === "" || !Number.isFinite(amount) || amount < 0) return null;
  return unitCost(amount, costRate, units.paid + units.free);
}

/**
 * The unit cost of every row that is received. Free goods in a row of their own
 * share the cost of the rows with the same product; with no such row they cost 0.
 */
export function costsOf(lines: ReviewLine[], costRate: number): Map<number, number> {
  const costs = new Map<number, number>();
  const rows = lines.flatMap((line) => {
    const units = unitsOf(line);
    const cost = costOf(line, costRate);
    if (!line.included || !units || cost === null) return [];
    costs.set(line.key, cost);
    return [{ line, units: units.paid + units.free, amount: Number(line.amount) }];
  });
  for (const { line } of rows.filter((row) => row.amount === 0 && row.line.productId)) {
    const same = rows.filter((row) => row.line.productId === line.productId);
    const sum = (of: "units" | "amount") => same.reduce((total, row) => total + row[of], 0);
    const shared = unitCost(sum("amount"), costRate, sum("units"));
    for (const row of same) costs.set(row.line.key, shared);
  }
  return costs;
}

/**
 * A cost that does not fit the selling price, which almost always means the
 * pack size is wrong: above the price, or under a tenth of it.
 */
export function oddCost(cost: number, salePrice: number): "high" | "low" | null {
  if (salePrice <= 0 || cost <= 0) return null;
  if (cost > salePrice) return "high";
  if (cost < salePrice / 10) return "low";
  return null;
}

export type LineProblem = "product" | "confirm" | "units" | "amount" | "lotSum" | "lotDetails" | "expired";

/** What still has to be done on a row; empty when it is ready to save. */
export function lineProblems(
  line: ReviewLine,
  isDrug: boolean,
  receiving: boolean,
  today: string,
): LineProblem[] {
  if (!line.included) return [];
  if (!line.productId) return ["product"];
  const problems: LineProblem[] = [];
  const units = unitsOf(line);
  if (!line.confirmed) problems.push("confirm");
  if (!units) problems.push("units");
  if (costOf(line, 1) === null && units) problems.push("amount");
  if (units && line.lots.length > 1) {
    const lots = line.lots.map((lot) => count(lot.quantity));
    const sum = lots.reduce((a, b) => a + b, 0);
    if (lots.some((n) => !Number.isInteger(n) || n < 1) || sum !== units.paid + units.free) problems.push("lotSum");
  }
  if (receiving && isDrug && line.lots.some((lot) => !lot.batchNumber.trim() || !lot.expiryDate)) {
    problems.push("lotDetails");
  }
  // Expired goods go back to the supplier, not into stock.
  if (receiving && line.lots.some((lot) => lot.expiryDate && lot.expiryDate < today)) problems.push("expired");
  return problems;
}

export type ReviewItem = {
  productId: string;
  quantity: number;
  costPrice: number;
  batchNumber: string;
  expiryDate: string;
};

/** The purchase items of the rows, one per lot. */
export function itemsOf(lines: ReviewLine[], costRate: number): ReviewItem[] {
  const costs = costsOf(lines, costRate);
  return lines.flatMap((line) => {
    const units = unitsOf(line);
    const costPrice = costs.get(line.key);
    if (!units || costPrice === undefined) return [];
    return line.lots.map((lot) => ({
      productId: line.productId,
      quantity: line.lots.length > 1 ? count(lot.quantity) : units.paid + units.free,
      costPrice,
      batchNumber: lot.batchNumber.trim(),
      expiryDate: lot.expiryDate,
    }));
  });
}

/**
 * What the rows cost as billed. Unit costs are rounded to satang, so a box of
 * 300 for ฿100 would otherwise be saved as 300 × ฿0.33 = ฿99.
 */
export function billedTotal(lines: ReviewLine[], costRate: number): number {
  const costs = costsOf(lines, costRate);
  return round2(
    lines.reduce((sum, line) => (costs.has(line.key) ? sum + Number(line.amount) : sum), 0) * costRate,
  );
}

export type BillWarning =
  | { kind: "orderOnly" | "totalMismatch" | "totalUnknown" | "noInvoice" | "noSupplier"; id: string }
  | { kind: PageProblem; id: string };

/**
 * What is odd about the bill as a whole. Each one stops the save until a
 * person says it is right. The id changes with the numbers behind it, so an
 * answer does not outlive the thing it was about.
 */
export function billWarnings(input: {
  totals: BillTotals;
  pageProblem: PageProblem | null;
  /** The paper only confirms an order; the bill itself comes later. */
  orderOnly: boolean;
  invoice: string;
  supplierId: string;
}): BillWarning[] {
  const { totals, pageProblem, orderOnly, invoice, supplierId } = input;
  const out: BillWarning[] = [];
  if (orderOnly) out.push({ kind: "orderOnly", id: "orderOnly" });
  if (pageProblem) out.push({ kind: pageProblem, id: pageProblem });
  if (totals.status === "mismatch") {
    out.push({ kind: "totalMismatch", id: `totalMismatch ${totals.lines} ${totals.printed}` });
  }
  if (totals.status === "unknown") out.push({ kind: "totalUnknown", id: `totalUnknown ${totals.lines}` });
  if (!invoiceKey(invoice)) out.push({ kind: "noInvoice", id: "noInvoice" });
  if (!supplierId) out.push({ kind: "noSupplier", id: "noSupplier" });
  return out;
}

/** What to remember from the confirmed rows, one entry per item and unit. */
export function matchesOf(lines: ReviewLine[]): (Remembered & { name: string })[] {
  const out = new Map<string, Remembered & { name: string }>();
  for (const line of lines) {
    if (!line.included || !line.confirmed || !line.productId || !canRemember(line.read)) continue;
    const match = {
      itemKey: itemKey(line.read),
      unitKey: unitKey(line.read.unit),
      name: line.read.name.trim().slice(0, 300) || line.read.code!.trim(),
      productId: line.productId,
      factor: Number(line.factor),
    };
    out.set(`${match.itemKey} ${match.unitKey}`, match);
  }
  return [...out.values()];
}
