import type { MessageKey, Translate } from "@/i18n/messages";

/*
 * Selling units in Thai and English. Products keep the unit as the pharmacy
 * typed it ("ขวด", "pcs"); this list gives its name in both languages where
 * both are printed (shelf price tags). The names are the `units` messages, and
 * the English ones are the client's from the sample page of 26 December 2026.
 */

const ALIASES = {
  bottle: ["ขวด", "bottle", "bottles", "btl"],
  box: ["กล่อง", "box", "boxes"],
  piece: ["ชิ้น", "อัน", "piece", "pieces", "pc", "pcs", "each", "unit"],
  tube: ["หลอด", "tube", "tubes"],
  strip: ["แผง", "strip", "strips", "blister"],
  jar: ["กระปุก", "jar", "jars"],
  sachet: ["ซอง", "sachet", "sachets"],
  can: ["กระป๋อง", "can", "cans"],
  wrap: ["ห่อ"],
  roll: ["ม้วน", "roll", "rolls"],
  tin: ["ตลับ", "tin", "tins"],
  pack: ["แพ็ค", "แพค", "แพ็ก", "แพก", "pack", "packs", "pkt", "packet"],
  tablet: ["เม็ด", "tablet", "tablets", "tab", "tabs"],
  capsule: ["แคปซูล", "capsule", "capsules", "cap", "caps"],
  bag: ["ถุง", "bag", "bags"],
  set: ["ชุด", "set", "sets"],
  pair: ["คู่", "pair", "pairs"],
  sheet: ["แผ่น", "sheet", "sheets"],
} as const;

export type UnitKey = keyof typeof ALIASES;

const BY_NAME = new Map<string, UnitKey>(
  (Object.entries(ALIASES) as [UnitKey, readonly string[]][]).flatMap(([key, names]) =>
    names.map((name) => [name.normalize("NFC"), key] as const),
  ),
);

/** The listed unit a saved unit text means, or null when it is not in the list. */
export function unitKeyOf(unit: string): UnitKey | null {
  return BY_NAME.get(unit.normalize("NFC").trim().toLowerCase().replace(/[.\s]+/g, "")) ?? null;
}

/**
 * "ต่อขวด" and "per bottle" for a price tag. A unit that is not in the list
 * prints as it was typed, in the language it was typed in.
 */
export function perUnitLines(unit: string, th: Translate, en: Translate): string[] {
  const key = unitKeyOf(unit);
  if (key) {
    const name = `units.${key}` as MessageKey;
    return [th("units.per", { unit: th(name) }), en("units.per", { unit: en(name) })];
  }
  const text = unit.trim();
  if (!text) return [];
  return [(/[\u0e00-\u0e7f]/.test(text) ? th : en)("units.per", { unit: text })];
}
