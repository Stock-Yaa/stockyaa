import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { DbOrTx, Tx } from "@/db";
import {
  drugGpuIngredients,
  drugGpus,
  drugTmtProducts,
  productFlagOverrides,
  productLegalClasses,
  products,
  regulatoryIngredientFlags,
  users,
  REGULATORY_FLAGS,
  type FormGroup,
  type LegalClass,
  type RegulatoryFlag,
} from "@/db/schema";

/*
 * Legal class history and regulatory flags (Module 5, step A). Server-side.
 *
 * Class: product_legal_classes holds every class a product has had, with the
 * day each started; products.legal_class is the one in effect today. Sales
 * look up the class in effect on the sale day, so a change scheduled for a
 * later date only applies from that date.
 *
 * Flags: worked out from the product's TMT ingredients (product -> TPU -> GPU
 * -> ingredients) against regulatory_ingredient_flags, filtered by dosage
 * form, then corrected by the admin's per-product overrides.
 */

/** Words that make a dosage form "solid" (tablets and capsules). */
const SOLID_FORM_WORDS = ["tablet", "capsule", "เม็ด", "แคปซูล"];

/** Whether a dosage form falls in an ingredient rule's form group. */
export function formMatches(group: FormGroup, dosageForm: string | null, liquidWords: readonly string[]): boolean {
  if (group === "any") return true;
  const form = (dosageForm ?? "").trim().toLowerCase();
  if (!form) return false;
  const words = group === "liquid" ? liquidWords : SOLID_FORM_WORDS;
  return words.some((word) => {
    const w = word.trim().toLowerCase();
    return w !== "" && form.includes(w);
  });
}

/**
 * Solid or liquid, for the sale limits: by the dosage form words, else liquid
 * when a bottle size is set; null when neither tells.
 */
export function limitFormOf(
  dosageForm: string | null | undefined,
  packVolumeMl: number | null,
  liquidWords: readonly string[],
): "solid" | "liquid" | null {
  if (formMatches("liquid", dosageForm ?? null, liquidWords)) return "liquid";
  if (formMatches("solid", dosageForm ?? null, liquidWords)) return "solid";
  return packVolumeMl ? "liquid" : null;
}

/** Clean list of liquid dosage form words from a settings text box (one per line or comma-separated). */
export function parseFormWords(text: string): string[] {
  const words = text
    .split(/[\n,]/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(words)];
}

export type IngredientRule = { ingredient: string; flag: RegulatoryFlag; formGroup: FormGroup };

/**
 * The automatic flags of one product: each rule whose ingredient word is part
 * of any of the product's ingredients (so "chlorphenamine" matches
 * "chlorphenamine maleate", and a combination product matches on any
 * ingredient) and whose form group covers the dosage form. Maps each flag to
 * the ingredient that gave it.
 */
export function matchFlags(
  ingredients: readonly string[],
  dosageForm: string | null,
  rules: readonly IngredientRule[],
  liquidWords: readonly string[],
): Partial<Record<RegulatoryFlag, string>> {
  const found: Partial<Record<RegulatoryFlag, string>> = {};
  for (const raw of ingredients) {
    const ingredient = raw.trim().toLowerCase();
    for (const rule of rules) {
      const word = rule.ingredient.trim().toLowerCase();
      if (found[rule.flag] || !word || !ingredient.includes(word)) continue;
      if (!formMatches(rule.formGroup, dosageForm, liquidWords)) continue;
      found[rule.flag] = raw;
    }
  }
  return found;
}

export type ProductFlags = {
  /** The flags in effect: automatic ones plus added, minus removed. */
  flags: RegulatoryFlag[];
  /** Automatic flags and the ingredient that gave each. */
  automatic: Partial<Record<RegulatoryFlag, string>>;
  /** The admin's corrections. */
  overrides: Partial<Record<RegulatoryFlag, "add" | "remove">>;
  /** Dosage form: the TMT one when the product has a TPU, else the product's own. */
  dosageForm?: string | null;
};

const byFlagOrder = (a: RegulatoryFlag, b: RegulatoryFlag) =>
  REGULATORY_FLAGS.indexOf(a) - REGULATORY_FLAGS.indexOf(b);

/** The regulatory flags of each of the pharmacy's products in `productIds`. */
export async function productFlags(
  db: DbOrTx,
  pharmacyId: string,
  productIds: string[],
  liquidWords: readonly string[],
): Promise<Map<string, ProductFlags>> {
  const result = new Map<string, ProductFlags>();
  if (productIds.length === 0) return result;

  // One query at a time: `db` may be a transaction on a single connection.
  const productRows = await db
    .select({ id: products.id, tpuId: products.tpuId, dosageForm: products.dosageForm })
    .from(products)
    .where(and(eq(products.pharmacyId, pharmacyId), inArray(products.id, productIds)));
  const overrideRows = await db
    .select({ productId: productFlagOverrides.productId, flag: productFlagOverrides.flag, mode: productFlagOverrides.mode })
    .from(productFlagOverrides)
    .where(and(eq(productFlagOverrides.pharmacyId, pharmacyId), inArray(productFlagOverrides.productId, productIds)));
  const rules = await db
    .select({
      ingredient: regulatoryIngredientFlags.ingredient,
      flag: regulatoryIngredientFlags.flag,
      formGroup: regulatoryIngredientFlags.formGroup,
    })
    .from(regulatoryIngredientFlags)
    .where(eq(regulatoryIngredientFlags.active, true));

  // TPU -> GPU -> ingredients and dosage form. The drug tables have no keys
  // to products (each sync replaces them), so join by code.
  const tpuIds = [...new Set(productRows.flatMap((p) => (p.tpuId ? [p.tpuId] : [])))];
  const tmtRows = tpuIds.length
    ? await db
        .select({ tpuId: drugTmtProducts.tpuId, gpuId: drugTmtProducts.gpuId })
        .from(drugTmtProducts)
        .where(inArray(drugTmtProducts.tpuId, tpuIds))
    : [];
  const gpuIds = [...new Set(tmtRows.map((r) => r.gpuId))];
  const ingredientRows = gpuIds.length
    ? await db
        .select({ gpuId: drugGpuIngredients.gpuId, ingredient: drugGpuIngredients.ingredient })
        .from(drugGpuIngredients)
        .where(inArray(drugGpuIngredients.gpuId, gpuIds))
    : [];
  // A GPU can have several rows (age bands); the dosage form is the same on each.
  const formRows = gpuIds.length
    ? await db
        .selectDistinctOn([drugGpus.gpuId], { gpuId: drugGpus.gpuId, dosageForm: drugGpus.dosageForm })
        .from(drugGpus)
        .where(inArray(drugGpus.gpuId, gpuIds))
        .orderBy(drugGpus.gpuId, asc(drugGpus.sheetRow))
    : [];
  const gpuOfTpu = new Map(tmtRows.map((r) => [r.tpuId, r.gpuId]));
  const formOfGpu = new Map(formRows.map((r) => [r.gpuId, r.dosageForm]));
  const ingredientsOfGpu = new Map<number, string[]>();
  for (const row of ingredientRows) {
    const list = ingredientsOfGpu.get(row.gpuId) ?? [];
    list.push(row.ingredient);
    ingredientsOfGpu.set(row.gpuId, list);
  }

  for (const product of productRows) {
    const gpuId = product.tpuId ? gpuOfTpu.get(product.tpuId) : undefined;
    const dosageForm = (gpuId === undefined ? null : formOfGpu.get(gpuId)) || product.dosageForm || null;
    const automatic =
      gpuId === undefined ? {} : matchFlags(ingredientsOfGpu.get(gpuId) ?? [], dosageForm, rules, liquidWords);
    result.set(product.id, { flags: [], automatic, overrides: {}, dosageForm });
  }
  for (const row of overrideRows) {
    const entry = result.get(row.productId);
    if (entry) entry.overrides[row.flag] = row.mode;
  }
  for (const entry of result.values()) {
    entry.flags = REGULATORY_FLAGS.filter((flag) =>
      entry.overrides[flag] ? entry.overrides[flag] === "add" : Boolean(entry.automatic[flag]),
    ).sort(byFlagOrder);
  }
  return result;
}

/** The legal class of each product in effect on `day` (YYYY-MM-DD); unclassified when none. */
export async function legalClassesOn(
  db: DbOrTx,
  pharmacyId: string,
  productIds: string[],
  day: string,
): Promise<Map<string, LegalClass>> {
  const result = new Map<string, LegalClass>(productIds.map((id) => [id, "unclassified"]));
  if (productIds.length === 0) return result;
  const rows = await db
    .select({ productId: productLegalClasses.productId, legalClass: productLegalClasses.legalClass })
    .from(productLegalClasses)
    .where(
      and(
        eq(productLegalClasses.pharmacyId, pharmacyId),
        inArray(productLegalClasses.productId, productIds),
        lte(productLegalClasses.validFrom, day),
        or(isNull(productLegalClasses.validTo), gt(productLegalClasses.validTo, day)),
      ),
    );
  for (const row of rows) result.set(row.productId, row.legalClass);
  return result;
}

export type ClassHistoryRow = {
  id: string;
  legalClass: LegalClass;
  validFrom: string;
  validTo: string | null;
  note: string | null;
  setByName: string | null;
  createdAt: Date;
};

/** The class history of each product, newest first. */
export async function classHistories(
  db: DbOrTx,
  pharmacyId: string,
  productIds: string[],
): Promise<Map<string, ClassHistoryRow[]>> {
  const result = new Map<string, ClassHistoryRow[]>();
  if (productIds.length === 0) return result;
  const rows = await db
    .select({
      productId: productLegalClasses.productId,
      id: productLegalClasses.id,
      legalClass: productLegalClasses.legalClass,
      validFrom: productLegalClasses.validFrom,
      validTo: productLegalClasses.validTo,
      note: productLegalClasses.note,
      setByName: users.name,
      createdAt: productLegalClasses.createdAt,
    })
    .from(productLegalClasses)
    .leftJoin(users, eq(users.id, productLegalClasses.setBy))
    .where(and(eq(productLegalClasses.pharmacyId, pharmacyId), inArray(productLegalClasses.productId, productIds)))
    .orderBy(desc(productLegalClasses.validFrom), desc(productLegalClasses.createdAt));
  for (const { productId, ...row } of rows) {
    const list = result.get(productId) ?? [];
    list.push(row);
    result.set(productId, list);
  }
  return result;
}

export type SetClassResult =
  | { ok: true; changed: number }
  | { ok: false; reason: "notFound" }
  | { ok: false; reason: "beforeLastChange"; productName: string; lastChange: string };

/**
 * Gives the products `legalClass` from `validFrom`. For each product the open
 * history row is closed on that day and a new one added; products already
 * heading for that class are left alone. A date before a product's last
 * change is refused, for all of them. Call inside a transaction.
 */
export async function setLegalClass(
  tx: Tx,
  input: {
    pharmacyId: string;
    productIds: string[];
    legalClass: LegalClass;
    validFrom: string;
    today: string;
    note: string | null;
    userId: string;
  },
): Promise<SetClassResult> {
  const ids = [...new Set(input.productIds)];
  // Lock the products so two changes to the same one cannot interleave.
  const locked = await tx
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(and(eq(products.pharmacyId, input.pharmacyId), inArray(products.id, ids)))
    .orderBy(products.id)
    .for("update");
  if (locked.length !== ids.length) return { ok: false, reason: "notFound" };
  const nameOf = new Map(locked.map((p) => [p.id, p.name]));

  const open = await tx
    .select({
      id: productLegalClasses.id,
      productId: productLegalClasses.productId,
      legalClass: productLegalClasses.legalClass,
      validFrom: productLegalClasses.validFrom,
    })
    .from(productLegalClasses)
    .where(
      and(
        eq(productLegalClasses.pharmacyId, input.pharmacyId),
        inArray(productLegalClasses.productId, ids),
        isNull(productLegalClasses.validTo),
      ),
    );
  const openOf = new Map(open.map((row) => [row.productId, row]));

  for (const id of ids) {
    const row = openOf.get(id);
    if (row && input.validFrom < row.validFrom) {
      return { ok: false, reason: "beforeLastChange", productName: nameOf.get(id) ?? "", lastChange: row.validFrom };
    }
  }
  // Already heading for this class (or unclassified with no history): nothing to record.
  const changing = ids.filter((id) => (openOf.get(id)?.legalClass ?? "unclassified") !== input.legalClass);
  if (changing.length === 0) return { ok: true, changed: 0 };

  const toClose = changing.flatMap((id) => {
    const row = openOf.get(id);
    return row ? [row.id] : [];
  });
  if (toClose.length > 0) {
    await tx
      .update(productLegalClasses)
      .set({ validTo: input.validFrom })
      .where(and(eq(productLegalClasses.pharmacyId, input.pharmacyId), inArray(productLegalClasses.id, toClose)));
  }
  for (let i = 0; i < changing.length; i += 500) {
    await tx.insert(productLegalClasses).values(
      changing.slice(i, i + 500).map((productId) => ({
        pharmacyId: input.pharmacyId,
        productId,
        legalClass: input.legalClass,
        validFrom: input.validFrom,
        note: input.note,
        setBy: input.userId,
      })),
    );
  }
  // From today or earlier: it is the class in effect now. A later date is
  // picked up on that day by refreshCurrentClasses.
  if (input.validFrom <= input.today) {
    await tx
      .update(products)
      .set({ legalClass: input.legalClass })
      .where(and(eq(products.pharmacyId, input.pharmacyId), inArray(products.id, changing)));
  }
  return { ok: true, changed: changing.length };
}

/**
 * Brings products.legal_class up to date with the history: a change
 * scheduled for a later date takes effect once that day has come. Run by the
 * notification scan, so at most a few minutes after midnight.
 */
export async function refreshCurrentClasses(db: DbOrTx, pharmacyId: string, today: string): Promise<void> {
  await db
    .update(products)
    .set({ legalClass: sql`${productLegalClasses.legalClass}` })
    .from(productLegalClasses)
    .where(
      and(
        eq(productLegalClasses.productId, products.id),
        eq(productLegalClasses.pharmacyId, pharmacyId),
        eq(products.pharmacyId, pharmacyId),
        lte(productLegalClasses.validFrom, today),
        or(isNull(productLegalClasses.validTo), gt(productLegalClasses.validTo, today)),
        ne(products.legalClass, productLegalClasses.legalClass),
      ),
    );
}

/** Active products still waiting for a legal class. */
export async function countUnclassified(db: DbOrTx, pharmacyId: string): Promise<number> {
  return db.$count(
    products,
    and(eq(products.pharmacyId, pharmacyId), eq(products.isActive, true), eq(products.legalClass, "unclassified")),
  );
}
