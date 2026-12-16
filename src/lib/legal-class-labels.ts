import type { LegalClass, RegulatoryFlag } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";

/*
 * Legal classes and regulatory flags: labels and the rules that hang on a
 * class. Client-safe.
 */

export const LEGAL_CLASS_LABEL: Record<LegalClass, MessageKey> = {
  household: "legalClass.household",
  packaged: "legalClass.packaged",
  dangerous: "legalClass.dangerous",
  special_controlled: "legalClass.specialControlled",
  psychotropic: "legalClass.psychotropic",
  narcotic_3: "legalClass.narcotic3",
  non_drug: "legalClass.nonDrug",
  unclassified: "legalClass.unclassified",
};

/** Short form for badges on the till and in lists. */
export const LEGAL_CLASS_SHORT: Partial<Record<LegalClass, MessageKey>> = {
  dangerous: "legalClass.dangerousShort",
  special_controlled: "legalClass.specialControlledShort",
};

export const LEGAL_CLASS_TONE: Record<LegalClass, "muted" | "info" | "warning" | "danger" | "success"> = {
  household: "success",
  packaged: "success",
  dangerous: "warning",
  special_controlled: "danger",
  psychotropic: "danger",
  narcotic_3: "danger",
  non_drug: "muted",
  unclassified: "muted",
};

export const FLAG_LABEL: Record<RegulatoryFlag, MessageKey> = {
  ky11: "legalClass.flagKy11",
  limit_tramadol: "legalClass.flagLimitTramadol",
  limit_dxm: "legalClass.flagLimitDxm",
  limit_antihistamine_liquid: "legalClass.flagLimitAntihistamine",
};

/** Classes that may only be sold while a pharmacist is on duty (when the branch's lock is on). */
export const PHARMACIST_CLASSES: readonly LegalClass[] = [
  "dangerous",
  "special_controlled",
  "psychotropic",
  "narcotic_3",
];

/** Every class except non_drug is a drug. */
export const isDrugClass = (legalClass: LegalClass) => legalClass !== "non_drug";
