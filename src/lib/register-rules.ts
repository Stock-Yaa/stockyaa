import type { LegalClass, RegisterForm, RegulatoryFlag } from "@/db/schema";
import { isDrugClass } from "./legal-class-labels";

/*
 * Which ข.ย. register a line belongs in, and how the registers are printed
 * (Module 5, section 7). Client-safe: the till uses the same rules.
 *
 * ข.ย.9  purchases (and transfers in) of every drug
 * ข.ย.10 sales of specially controlled drugs
 * ข.ย.11 sales of the dangerous drugs the FDA lists (the ky11 flag)
 * ข.ย.12 every drug sold on a prescription
 */

/** Registers a sold line goes into, from its class and flags on the sale day. */
export function saleRegisterForms(
  line: { legalClass: LegalClass; flags: readonly RegulatoryFlag[] },
  onPrescription: boolean,
): RegisterForm[] {
  const forms: RegisterForm[] = [];
  if (line.legalClass === "special_controlled") forms.push("ky10");
  if (line.flags.includes("ky11")) forms.push("ky11");
  if (onPrescription && isDrugClass(line.legalClass)) forms.push("ky12");
  return forms;
}

/** A line of ข.ย.10 or ข.ย.11 needs the buyer's full name. */
export function needsBuyerName(line: { legalClass: LegalClass; flags: readonly RegulatoryFlag[] }): boolean {
  return line.legalClass === "special_controlled" || line.flags.includes("ky11");
}

/** A specially controlled drug is sold on prescription unless a pharmacist decides otherwise. */
export function needsPrescription(line: { legalClass: LegalClass }): boolean {
  return line.legalClass === "special_controlled";
}

/** Drug name as the register shows it: the name, with the strength when the name lacks it. */
export function registerProductName(name: string, strength: string | null): string {
  const s = strength?.trim();
  if (!s || name.toLowerCase().includes(s.toLowerCase())) return name;
  return `${name} ${s}`;
}

const THAI_MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
];

/** "2026-12-13" as the forms write it: 13/12/2569 (Buddhist year). */
export function thaiDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${d}/${m}/${y + 543}`;
}

/** "2026-12-13" as "13 ธันวาคม 2569". */
export function thaiLongDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`;
}

/** Official Thai titles, printed on the forms (the forms are Thai only). */
export const REGISTER_TITLE: Record<RegisterForm, { code: string; title: string }> = {
  ky9: { code: "ข.ย.9", title: "บัญชีการซื้อยา" },
  ky10: { code: "ข.ย.10", title: "บัญชีการขายยาควบคุมพิเศษ" },
  ky11: {
    code: "ข.ย.11",
    title: "บัญชีการขายยาอันตราย เฉพาะรายการยาที่เลขาธิการคณะกรรมการอาหารและยากำหนด",
  },
  ky12: {
    code: "ข.ย.12",
    title:
      "บัญชีการขายยาตามใบสั่งของผู้ประกอบวิชาชีพเวชกรรม ผู้ประกอบโรคศิลปะ หรือผู้ประกอบวิชาชีพการสัตวแพทย์",
  },
};

/** Printed on an empty period. */
export const EMPTY_REGISTER_LINE: Record<RegisterForm, string> = {
  ky9: "ไม่มีการซื้อ",
  ky10: "ไม่มีการจำหน่าย",
  ky11: "ไม่มีการจำหน่าย",
  ky12: "ไม่มีการจำหน่าย",
};

/** Where stock that came by transfer was obtained, as the register writes it. */
export const transferSource = (branchName: string) => `รับโอนจากสาขา ${branchName}`;
/** Stock loaded as an opening balance has no seller. */
export const OPENING_SOURCE = "ยอดยกมา";
/** A lot with no number. */
export const UNKNOWN_LOT = "ไม่ระบุ";
/** Note on a reversing line. */
export const reversalNote = (documentNo: string | null) => `คืนยา / ยกเลิก บิล ${documentNo ?? ""}`.trim();
/** Note with the lot's balance after a sale. */
export const balanceNote = (balance: number, unit: string) => `เหลือ ${balance} ${unit}`;

/** The registers of a sheet per product and lot. */
export const SHEET_FORMS: readonly RegisterForm[] = ["ky10", "ky11"];
export const isSheetForm = (form: RegisterForm) => SHEET_FORMS.includes(form);
