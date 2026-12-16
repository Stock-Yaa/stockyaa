import type { FormGroup } from "@/db/schema";
import type { MessageKey, Translate } from "@/i18n/messages";
import type { LimitRule } from "./sale-limits";

/* Labels for the sale limits and the ingredient rules. Client-safe. */

export const FORM_GROUP_LABEL: Record<FormGroup, MessageKey> = {
  any: "saleLimits.formAny",
  liquid: "saleLimits.formLiquidOnly",
  solid: "saleLimits.formSolidOnly",
};

/** "At most 3 bottles · 180 ml in total · Buyer 17 or older". */
export function describeLimit(
  rule: Pick<LimitRule, "formGroup" | "maxUnits" | "maxVolumeMl" | "minBuyerAge">,
  t: Translate,
  number: (value: number) => string,
): string {
  const parts: string[] = [];
  if (rule.maxUnits !== null) {
    const key: MessageKey =
      rule.formGroup === "solid"
        ? "saleLimits.ruleUnits"
        : rule.formGroup === "liquid"
          ? "saleLimits.ruleBottles"
          : "saleLimits.ruleAnyUnits";
    parts.push(t(key, { count: number(rule.maxUnits) }));
  }
  if (rule.maxVolumeMl !== null) parts.push(t("saleLimits.ruleVolume", { ml: number(rule.maxVolumeMl) }));
  if (rule.minBuyerAge !== null) parts.push(t("saleLimits.ruleAge", { age: rule.minBuyerAge }));
  return parts.join(" · ");
}
