import type { FormGroup, RegulatoryFlag } from "@/db/schema";

/*
 * Legal sale quantity limits (Module 5, step E). Pure, so the till and the
 * server use the same check: the till to warn while the cart is built, the
 * server to refuse when the sale is saved.
 *
 * A rule covers the cart lines that carry its flag and whose dosage form is in
 * its form group. Those lines are added together: tablets, capsules or bottles
 * (units sold × pieces per unit) against `maxUnits`, and ml of liquid against
 * `maxVolumeMl`. Each rule is checked on its own, so one sale may hold both
 * dextromethorphan tablets and liquid, each within its own limit.
 */

/** Solid (tablets, capsules) or liquid; null when the dosage form is not known. */
export type LimitForm = "solid" | "liquid" | null;

export type LimitRule = {
  id: string;
  flag: RegulatoryFlag;
  formGroup: FormGroup;
  maxUnits: number | null;
  maxVolumeMl: number | null;
  minBuyerAge: number | null;
  messageTh: string;
  messageEn: string;
};

export type LimitLine = {
  productId: string;
  quantity: number;
  flags: readonly RegulatoryFlag[];
  form: LimitForm;
  /** Tablets, capsules or bottles in one unit sold; null = 1. */
  piecesPerUnit: number | null;
  /** Size of one bottle in ml; null = not known (only bottles are counted). */
  packVolumeMl: number | null;
};

export type LimitTotal = {
  rule: LimitRule;
  /** Tablets, capsules or bottles in the cart under this rule. */
  units: number;
  /** Known ml in the cart under this rule. */
  volumeMl: number;
  /** Lines under this rule whose bottle size is missing (ml not checked for them). */
  volumeMissing: string[];
  over: boolean;
};

/**
 * Whether a rule covers a line. A line whose form is not known falls under
 * every rule of its flag: the stricter reading, until the product's dosage
 * form or bottle size is filled in.
 */
export function ruleCovers(rule: LimitRule, line: LimitLine): boolean {
  if (!line.flags.includes(rule.flag)) return false;
  return rule.formGroup === "any" || line.form === null || line.form === rule.formGroup;
}

/** The totals of every rule that covers at least one line of the cart. */
export function limitTotals(lines: readonly LimitLine[], rules: readonly LimitRule[]): LimitTotal[] {
  const totals: LimitTotal[] = [];
  for (const rule of rules) {
    const covered = lines.filter((line) => line.quantity > 0 && ruleCovers(rule, line));
    if (covered.length === 0) continue;
    let units = 0;
    let volumeMl = 0;
    const volumeMissing: string[] = [];
    for (const line of covered) {
      const pieces = line.quantity * (line.piecesPerUnit && line.piecesPerUnit > 0 ? line.piecesPerUnit : 1);
      units += pieces;
      if (rule.maxVolumeMl !== null) {
        if (line.packVolumeMl && line.packVolumeMl > 0) volumeMl += pieces * line.packVolumeMl;
        else volumeMissing.push(line.productId);
      }
    }
    volumeMl = Math.round(volumeMl * 100) / 100;
    const over =
      (rule.maxUnits !== null && units > rule.maxUnits) ||
      (rule.maxVolumeMl !== null && volumeMl > rule.maxVolumeMl);
    totals.push({ rule, units, volumeMl, volumeMissing, over });
  }
  return totals;
}

/** The rules the cart breaks. */
export function limitsBroken(lines: readonly LimitLine[], rules: readonly LimitRule[]): LimitRule[] {
  return limitTotals(lines, rules)
    .filter((total) => total.over)
    .map((total) => total.rule);
}

/** The youngest age the buyer may be for this cart (the cashier confirms it); null when no rule asks. */
export function minimumBuyerAge(lines: readonly LimitLine[], rules: readonly LimitRule[]): number | null {
  let age: number | null = null;
  for (const total of limitTotals(lines, rules)) {
    const min = total.rule.minBuyerAge;
    if (min !== null && min > 0 && (age === null || min > age)) age = min;
  }
  return age;
}

/** A rule's refusal message in the reader's language. */
export function limitMessage(rule: LimitRule, locale: string): string {
  return locale === "th" ? rule.messageTh : rule.messageEn;
}

/** The flags that carry a sale limit. */
export const LIMIT_FLAGS: readonly RegulatoryFlag[] = ["limit_tramadol", "limit_dxm", "limit_antihistamine_liquid"];
