/*
 * Barcodes as bars, for printing. Pure and client-safe. Retail numbers are
 * drawn in their own symbology (EAN-13, UPC-A, EAN-8), so a scanner gives back
 * exactly the number that is saved; anything else (an in-house code, a number
 * with a wrong check digit) is drawn as Code 128, which takes any text.
 */

export type Barcode = {
  kind: "ean13" | "upca" | "ean8" | "code128";
  /** One character per module, "1" = black, without the quiet zones. */
  modules: string;
};

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const flip = (code: string) => [...code].map((c) => (c === "1" ? "0" : "1")).join("");
const R = L.map(flip);
const G = R.map((code) => [...code].reverse().join(""));
/** Which left-hand digits of an EAN-13 use G codes, by its first digit. */
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** The check digit of a retail number is right (weights 3, 1, 3… from the right). */
export function validCheckDigit(digits: string): boolean {
  const values = [...digits].map(Number);
  const check = values.pop();
  const sum = values.reverse().reduce((total, n, i) => total + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

function ean13(digits: string): string {
  const parity = PARITY[Number(digits[0])];
  const left = [...digits.slice(1, 7)].map((d, i) => (parity[i] === "L" ? L : G)[Number(d)]);
  const right = [...digits.slice(7)].map((d) => R[Number(d)]);
  return `101${left.join("")}01010${right.join("")}101`;
}

function ean8(digits: string): string {
  const left = [...digits.slice(0, 4)].map((d) => L[Number(d)]);
  const right = [...digits.slice(4)].map((d) => R[Number(d)]);
  return `101${left.join("")}01010${right.join("")}101`;
}

/** Bar and space widths of Code 128 values 0-105; the stop pattern is separate. */
const CODE128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 " +
  "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 " +
  "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
  "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 " +
  "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
  "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232"
).split(" ");
const CODE128_STOP = "2331112";
const START_B = 104;
const START_C = 105;

function code128(text: string): string {
  // Digit pairs (set C) take half the room; everything else is set B.
  const pairs = /^(\d\d)+$/.test(text);
  const values = pairs
    ? [START_C, ...(text.match(/\d\d/g) ?? []).map(Number)]
    : [START_B, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  const check = values.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103;
  return [...values, check]
    .map((v) => CODE128[v])
    .concat(CODE128_STOP)
    .map((widths) => [...widths].map((w, i) => (i % 2 === 0 ? "1" : "0").repeat(Number(w))).join(""))
    .join("");
}

/** The bars for a saved barcode; null when there is none or it cannot be drawn (Thai letters). */
export function encodeBarcode(value: string | null | undefined): Barcode | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  if (/^\d+$/.test(text) && validCheckDigit(text)) {
    if (text.length === 13) return { kind: "ean13", modules: ean13(text) };
    if (text.length === 12) return { kind: "upca", modules: ean13(`0${text}`) };
    if (text.length === 8) return { kind: "ean8", modules: ean8(text) };
  }
  return /^[\x20-\x7e]+$/.test(text) ? { kind: "code128", modules: code128(text) } : null;
}

/** SVG path of the bars in a box `modules.length` wide and 1 high. */
export function barsPath(modules: string): string {
  return [...modules.matchAll(/1+/g)].map((run) => `M${run.index} 0h${run[0].length}v1h-${run[0].length}z`).join("");
}
