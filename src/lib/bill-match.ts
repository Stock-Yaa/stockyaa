/*
 * Matches the lines of a supplier's bill to the pharmacy's own products by
 * name, and works out how many of our units one unit on the bill is. Pure and
 * client-safe: no database, no AI. The AI only reads the text off the photo.
 *
 * Suppliers write names their own way ("CEPHADOL 20x10s", 1 box) and we sell
 * in ours ("Cephadol 10s", per strip). A strength or size that differs is a
 * different product however close the names are, so those rule a match out.
 */

import { normalizeText } from "./thai-text";

export type MatchProduct = {
  id: string;
  name: string;
  /** The product's strength field, used when its name has none. */
  strength?: string | null;
  unit: string;
  packSize?: string | null;
  piecesPerUnit?: number | null;
};

/**
 * How sure a name match is. "likely" agrees on the name and on every strength
 * and size given; "check" is the closest product but something is unproven. A
 * person confirms both. "other" has a different strength, size or form: worth
 * listing when nothing else fits, never to be chosen for someone.
 */
export type MatchLevel = "likely" | "check" | "other";
export type NameMatch = { productId: string; score: number; level: MatchLevel };

type Parsed = {
  words: string[];
  forms: Set<string>;
  thai: string[];
  /** Strengths in mg; IU and percent keep their own unit ("5000iu", "0.1%"). */
  strengths: Set<string>;
  /** The strengths came from the product's strength field, not its name. */
  strengthsFromField: boolean;
  /** Net contents in ml or g (compared as one number: 1 ml of water is 1 g). */
  sizes: Set<number>;
  /** Pack counts from outer to inner: "10x10s" = [10, 10], "28s" = [28]. */
  counts: number[];
  /** Outer count of packs with a size: "12x60ml" = 12. */
  sizedOuter: number | null;
  /** Numbers without a unit ("CAPIROX-20", "SPF 50"), possibly a strength. */
  numbers: Set<string>;
  /** Single letters and garment sizes: "KREMIL-S", "Size XL". */
  letters: Set<string>;
  /** Colours, flavours and the like, the same word for Thai and English. */
  traits: Set<string>;
};

/**
 * What tells variants of one product apart. Thai names run words together, so
 * these are looked for inside the text; longer ones come first.
 */
const TRAITS: [RegExp, string][] = [
  [/สตรอ(?:เบอร์?รี่|เบอ)?|strawberry/g, "strawberry"],
  [/น้ำเงิน|สีฟ้า|ฟ้า|\bblue\b/g, "blue"],
  [/ส้ม|\borange\b/g, "orange"],
  [/มะนาว|\blemon\b|\blime\b/g, "lemon"],
  [/องุ่น|\bgrape\b/g, "grape"],
  [/เขียว|\bgreen\b/g, "green"],
  [/แดง|\bred\b/g, "red"],
  [/ชมพู|\bpink\b/g, "pink"],
  [/เหลือง|\byellow\b/g, "yellow"],
  [/ม่วง|\bpurple\b/g, "purple"],
  [/ขาว|\bwhite\b/g, "white"],
  [/ดำ|\bblack\b/g, "black"],
  [/ผู้ใหญ่|\badult\b/g, "adult"],
  [/เด็ก|\bkids?\b|\bchild(?:ren)?\b/g, "child"],
  [/ทารก|\binfant\b|\bbaby\b/g, "infant"],
  [/เล็ก|\bsmall\b|\bmini\b/g, "small"],
  [/ใหญ่|\bbig\b|\blarge\b/g, "big"],
  [/กลาง|\bmedium\b/g, "medium"],
];

/** Dosage forms and their spellings; two different ones are different products. */
const FORMS: Record<string, string> = {
  cream: "cream", crm: "cream", ครีม: "cream",
  oint: "ointment", ointment: "ointment",
  gel: "gel", เจล: "gel",
  lotion: "lotion", โลชั่น: "lotion",
  syrup: "liquid", syr: "liquid", susp: "liquid", suspension: "liquid", syrub: "liquid",
  spray: "spray", สเปรย์: "spray",
  drop: "drop", drops: "drop",
  inj: "injection", injection: "injection",
  supp: "suppository", suppo: "suppository", suppository: "suppository",
  shampoo: "shampoo", แชมพู: "shampoo",
  soap: "soap", สบู่: "soap",
  powder: "powder", แป้ง: "powder",
  patch: "patch", plaster: "patch",
};

// Suppliers print colours loosely, but these always make another product.
const TELLING_TRAITS = ["strawberry", "lemon", "grape", "child", "infant", "adult"];

// Words that say nothing about which product it is.
const NOISE = new Set([
  "new", "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules", "box", "pack",
  "the", "and", "with", "for", "of", "brand",
]);
const THAI_NOISE =
  /ราคาใหม่|แพ[็๊]?คใหม่|โฉมใหม่|กล่องละ|แผงละ|ขวดละ|เม็ด|แคปซูล|กล่อง|แผง|ขวด|หลอด|ซอง|ชิ้น|แผ่น|โหล|กระปุก|กระป๋อง|บรรจุ/g;

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * A name on a bill without remarks that are not part of it: "(แถม)", "Exp10/27".
 * Not the word "free", which is also in names ("paraben free").
 */
const withoutRemarks = (name: string) =>
  name
    .replace(/ของแถม|แถม|\(\s*(?:free|ฟรี)\s*\)/gi, " ")
    .replace(/exp\.?\s*:?\s*\d{1,2}\s?[/.-]\s?\d{2,4}(?:[/.-]\d{2,4})?/gi, " ");

function parse(name: string, strengthField?: string | null): Parsed {
  let s = withoutRemarks(normalizeText(name)).toLowerCase().replace(/[×✕]/g, "x").replace(/(\d),(\d{3})/g, "$1$2");
  const strengths = new Set<string>();
  const sizes = new Set<number>();
  const numbers = new Set<string>();
  let counts: number[] = [];
  let sizedOuter: number | null = null;
  const take = (pattern: RegExp, use: (m: string[]) => void) => {
    s = s.replace(pattern, (...m) => {
      use(m as unknown as string[]);
      return " ";
    });
  };

  // Concentration first ("100mg/5ml"), so its volume is not read as the pack size.
  take(/(\d+(?:\.\d+)?)\s*(mg|mcg|g)\s*\/\s*(\d+(?:\.\d+)?)?\s*(ml|cc|g|dose)/g, (m) =>
    strengths.add(toMg(m[1], m[2])),
  );
  // Combination strengths: "875/125 mg".
  take(/(\d+(?:\.\d+)?)\s*[/+]\s*(\d+(?:\.\d+)?)\s*(mg|mcg)/g, (m) => {
    strengths.add(toMg(m[1], m[3]));
    strengths.add(toMg(m[2], m[3]));
  });
  // Packs: 10x1x10s, 10x10s, 3x10's, 12x60ml, 15g*3.
  take(/(\d+)\s*[x*]\s*(\d+)\s*[x*]\s*(\d+)\s*(?:'?s|p|เม็ด|แคปซูล)?(?![\d.a-z%])/g, (m) => {
    counts = [Number(m[1]) * Number(m[2]), Number(m[3])];
  });
  take(/(\d+)\s*[x*]\s*(\d+(?:\.\d+)?)\s*(ml|cc|gm|g|มล\.?|กรัม)(?![a-z])/g, (m) => {
    sizedOuter = Number(m[1]);
    sizes.add(Number(m[2]));
  });
  take(/(\d+(?:\.\d+)?)\s*(ml|cc|gm|g|มล\.?|กรัม)\s*[x*]\s*(\d+)(?![\d.a-z])/g, (m) => {
    sizes.add(Number(m[1]));
    sizedOuter = Number(m[3]);
  });
  take(/(\d+)\s*[x*]\s*(\d+)\s*(?:'?s|p|pcs|sets?|เม็ด|แคปซูล|ซอง|ชุด|อัน|ชิ้น|แผ่น|ก้าน)(?![a-z])/g, (m) => {
    counts = [Number(m[1]), Number(m[2])];
  });
  take(/(\d+(?:\.\d+)?)\s*(mg|mcg|ug|µg|μg|มก\.?)(?![a-z])/g, (m) => strengths.add(toMg(m[1], m[2])));
  take(/(\d+(?:\.\d+)?)\s*(iu|i\.u\.|%)/g, (m) =>
    strengths.add(`${round(Number(m[1]))}${m[2] === "%" ? "%" : "iu"}`),
  );
  take(/(\d+(?:\.\d+)?)\s*(ml|cc|gm|g|มล\.?|กรัม)(?![a-z])/g, (m) => sizes.add(Number(m[1])));
  take(/(\d+(?:\.\d+)?)\s*(?:kg|l|ลิตร)(?![a-z])/g, (m) => sizes.add(Number(m[1]) * 1000));
  take(/(\d+)\s*(?:'?s|p|pcs|sets?|เม็ด|แคปซูล|ซอง|ชุด|อัน|ชิ้น|แผ่น|ก้าน)(?![a-z0-9])/g, (m) => {
    if (counts.length === 0) counts = [Number(m[1])];
    // "8s 15P": 15 packs of 8.
    else if (counts.length === 1) counts = [Number(m[1]), counts[0]];
  });
  take(/\d+(?:\.\d+)?/g, (m) => numbers.add(String(round(Number(m[0])))));

  const traits = new Set<string>();
  // A brand, not a colour.
  s = s.replace(/ขาวละออ/g, "khaolaor");
  for (const [pattern, trait] of TRAITS) take(pattern, () => traits.add(trait));

  const strengthsFromField = strengths.size === 0 && Boolean(strengthField);
  if (strengthsFromField && strengthField) {
    let sum = 0;
    const amounts = /(\d+(?:\.\d+)?)\s*(mg|mcg|g|iu|%)(?:\s*\/\s*(\d+(?:\.\d+)?)?\s*(ml|g)\b)?/g;
    for (const [, value, unit, per, perUnit] of strengthField.toLowerCase().matchAll(amounts)) {
      if (unit === "iu" || unit === "%") {
        strengths.add(`${round(Number(value))}${unit}`);
        continue;
      }
      const mg = Number(toMg(value, unit));
      strengths.add(String(mg));
      sum += mg;
      // "3 mg/1 mL" is printed as 0.3% on a bill.
      if (perUnit) strengths.add(`${round(mg / (Number(per ?? 1) || 1) / 10)}%`);
    }
    // "875 mg + 125 mg" is sold as 1000 mg.
    if (sum > 0) strengths.add(String(round(sum)));
  }

  const forms = new Set<string>();
  const words: string[] = [];
  const letters = new Set<string>();
  // "P.O.CARE" and "PO care" are the same name.
  for (const word of s.replace(/\b([a-z])\.(?=[a-z])/g, "$1").match(/[a-z]+/g) ?? []) {
    if (FORMS[word]) forms.add(FORMS[word]);
    else if (/^(?:[a-wyz]|xx?l|xs)$/.test(word)) letters.add(word);
    else if (word.length > 1 && !NOISE.has(word)) words.push(word);
  }
  const thai: string[] = [];
  for (const run of s.replace(THAI_NOISE, " ").match(/[\u0E00-\u0E7F]+/g) ?? []) {
    if (FORMS[run]) forms.add(FORMS[run]);
    else if (run.length > 1) thai.push(run);
  }
  return { words, forms, thai, strengths, strengthsFromField, sizes, counts, sizedOuter, numbers, letters, traits };
}

function toMg(value: string, unit: string): string {
  const factor = unit === "g" ? 1000 : /^(mcg|ug|µg|μg)$/.test(unit) ? 0.001 : 1;
  return String(round(Number(value) * factor));
}

/** 0–1: how alike two words are, allowing a typo or a cut-off ending in longer ones. */
function wordSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.length < 4) return 0;
  if (long.startsWith(short)) return Math.max(0.8, short.length / long.length);
  // At least this many letters differ, so it cannot reach 0.8.
  if (long.length - short.length > long.length * 0.2) return 0;
  const similarity = 1 - editDistance(a, b) / long.length;
  return similarity >= 0.8 ? similarity : 0;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

function bigrams(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < text.length - 1; i++) {
    const pair = text.slice(i, i + 2);
    out.set(pair, (out.get(pair) ?? 0) + 1);
  }
  return out;
}

/** A string with its letter pairs counted once, for many comparisons. */
type Pairs = { length: number; pairs: Map<string, number> };
const pairsOf = (text: string): Pairs => ({ length: text.length, pairs: bigrams(text) });

/** Dice similarity of two strings' letter pairs, 0–1. */
function diceSimilarity(a: Pairs, b: Pairs): number {
  if (a.length < 2 || b.length < 2) return 0;
  const [few, many] = a.pairs.size < b.pairs.size ? [a.pairs, b.pairs] : [b.pairs, a.pairs];
  let shared = 0;
  for (const [pair, n] of few) shared += Math.min(n, many.get(pair) ?? 0);
  return (2 * shared) / (a.length + b.length - 2);
}

const overlaps = <T>(a: Set<T>, b: Set<T>) => [...a].some((value) => b.has(value));

type Prepared = Parsed & {
  wordPairs: Pairs;
  thaiPairs: Pairs;
  /** Every number in the name, whatever it stands for. */
  printed: Set<string>;
};

/** Prepares the pharmacy's products once, then matches any number of bill lines. */
export function createMatcher(products: MatchProduct[]) {
  const prepare = (parsed: Parsed): Prepared => ({
    ...parsed,
    wordPairs: pairsOf(parsed.words.join("")),
    thaiPairs: pairsOf(parsed.thai.join("")),
    printed: new Set([
      ...parsed.numbers,
      ...parsed.strengths,
      ...[...parsed.sizes, ...parsed.counts, parsed.sizedOuter ?? 0].map(String),
      String(parsed.counts.reduce((x, y) => x * y, 1)),
    ]),
  });
  const entries = products.map((product) => ({
    product,
    parsed: prepare(parse(product.name, product.strength)),
  }));
  // A word that many products share ("cream", "durex") says less than a rare one.
  const frequency = new Map<string, number>();
  for (const { parsed } of entries) {
    for (const word of new Set(parsed.words)) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  const weigh = (word: string) =>
    Math.log(1 + entries.length / (1 + (frequency.get(word) ?? 0))) + 0.5;
  const weights = new Map([...frequency.keys()].map((word) => [word, weigh(word)]));
  const weight = (word: string) => weights.get(word) ?? weigh(word);
  // Products share many words, so each pair of words is compared once.
  const compared = new Map<string, Map<string, number>>();
  function similar(word: string, other: string): number {
    let known = compared.get(word);
    if (!known) compared.set(word, (known = new Map()));
    let similarity = known.get(other);
    if (similarity === undefined) known.set(other, (similarity = wordSimilarity(word, other)));
    return similarity;
  }

  function score(bill: Prepared, item: Prepared): { score: number; proven: boolean; other: boolean } {
    let base: number;
    let extraWord = false;
    if (bill.words.length > 0 && item.words.length > 0) {
      const total = [...bill.words, ...item.words].reduce((sum, w) => sum + weight(w), 0);
      let matched = 0;
      const free = [...item.words];
      for (const word of bill.words) {
        let best = 0;
        let at = -1;
        free.forEach((other, i) => {
          const similarity = similar(word, other);
          if (similarity > best) [best, at] = [similarity, i];
        });
        if (at >= 0) matched += best * (weight(word) + weight(free.splice(at, 1)[0]));
      }
      // Our product says something the bill does not ("MYBACIN ZINC" / "MYBACIN").
      extraWord = free.length > 0;
      // Joined letters catch "SIANGPURE" and "SIANG PURE".
      const joined = diceSimilarity(bill.wordPairs, item.wordPairs);
      base = Math.max(matched / total, joined * 0.95);
      if (joined >= 0.95) extraWord = false;
      // The brand comes first; a different first word is rarely the same product.
      if (similar(bill.words[0], item.words[0]) === 0 && joined < 0.8) base *= 0.75;
      if (bill.thai.length > 0 && item.thai.length > 0) {
        const thai = diceSimilarity(bill.thaiPairs, item.thaiPairs);
        base += thai > 0.5 ? 0.05 : -0.05;
      }
    } else {
      base = diceSimilarity(bill.thaiPairs, item.thaiPairs) * 0.95;
      // One name is Thai and the other English: nothing to compare.
      if (bill.thai.length === 0 || item.thai.length === 0) base = 0;
    }
    // The six checks below add at most 0.05 each: this one stays under every limit.
    if (base < 0.25) return { score: 0, proven: false, other: false };

    let proven = !extraWord;
    let other = false;
    // Strength: a bare number may be the strength ("CAPIROX-20" is 20 mg).
    const strengthsA = bill.strengths.size > 0 ? bill.strengths : bill.numbers;
    const strengthsB = item.strengths.size > 0 ? item.strengths : item.numbers;
    if (bill.strengths.size > 0 && item.strengths.size > 0) {
      if (overlaps(bill.strengths, item.strengths)) base += 0.05;
      else other = true;
    } else if (bill.strengths.size > 0 || item.strengths.size > 0) {
      if (overlaps(strengthsA, strengthsB)) base += 0.05;
      // A bill that prints no strength is normal when our name has none either.
      else if (!(item.strengthsFromField && bill.strengths.size === 0)) proven = false;
    }
    // Every number in our name must be somewhere on the bill: "Annylyn 21" is
    // not "ANNYLYN 28s", and SPF 30 is not SPF 50.
    if (item.numbers.size > 0 && [...item.numbers].some((n) => !bill.printed.has(n))) {
      base -= 0.12;
      proven = false;
    } else if (item.numbers.size > 0) base += 0.05;
    // Colour, flavour, size letter: another one is another product; one that
    // only our name has cannot be proven.
    for (const [ours, theirs] of [
      [item.traits, bill.traits],
      [item.letters, bill.letters],
    ]) {
      if (ours.size === 0) continue;
      if ([...ours].every((value) => theirs.has(value))) base += 0.05;
      else {
        proven = false;
        if (theirs.size > 0) base -= overlaps(ours, theirs) ? 0.1 : 0.2;
      }
    }
    if (TELLING_TRAITS.some((trait) => bill.traits.has(trait) && !item.traits.has(trait))) {
      base -= 0.05;
      proven = false;
    }
    if (bill.sizes.size > 0 && item.sizes.size > 0) {
      if (overlaps(bill.sizes, item.sizes)) base += 0.05;
      else other = true;
    } else if (bill.sizes.size !== item.sizes.size) {
      proven = false;
    }
    if (bill.forms.size > 0 && item.forms.size > 0) {
      if (!overlaps(bill.forms, item.forms)) other = true;
    } else if (bill.forms.size !== item.forms.size) {
      base -= 0.03;
      // A cream and a tablet of one brand can differ in this word alone.
      if (bill.sizes.size === 0 || item.sizes.size === 0) proven = false;
    }
    if (bill.counts.length > 0 && item.counts.length > 0) {
      if (countsAgree(bill.counts, item.counts)) base += 0.05;
      else {
        base -= 0.1;
        proven = false;
      }
    } else if (
      // Counted pieces against a volume: tablets and a syrup of one brand.
      (bill.counts.length > 0 && bill.sizes.size === 0 && item.sizes.size > 0 && item.counts.length === 0) ||
      (item.counts.length > 0 && item.sizes.size === 0 && bill.sizes.size > 0 && bill.counts.length === 0)
    ) {
      base -= 0.2;
      proven = false;
    }
    return { score: Math.max(0, base), proven: proven && !other, other };
  }

  /** The closest products to a name on a bill, best first (at most `limit`), "other" ones last. */
  function candidates(billName: string, limit = 5): NameMatch[] {
    const bill = prepare(parse(billName));
    const scored: { id: string; score: number; proven: boolean; other: boolean }[] = [];
    for (const { product, parsed } of entries) {
      const result = score(bill, parsed);
      if (result.score >= (result.other ? 0.7 : 0.55)) scored.push({ id: product.id, ...result });
    }
    scored.sort(
      (a, b) =>
        Number(a.other) - Number(b.other) || b.score - a.score || Number(b.proven) - Number(a.proven),
    );
    const clear = scored.length < 2 || scored[1].other || scored[0].score - scored[1].score >= 0.05;
    return scored.slice(0, limit).map(({ id, score, proven, other }, i) => ({
      productId: id,
      score: round(Math.min(1, score)),
      level: other ? "other" : i === 0 && proven && clear && score >= 0.85 ? "likely" : "check",
    }));
  }

  return { candidates };
}

/** "10x10s" agrees with "10s" (its strip) and "100s" (the whole box). */
function countsAgree(a: number[], b: number[]): boolean {
  const readings = (counts: number[]) =>
    new Set([counts.reduce((x, y) => x * y, 1), counts[counts.length - 1]]);
  return overlaps(readings(a), readings(b));
}

// ---------------------------------------------------------------- pack size

const STRIP = /แผง|strip|blister/i;
const BOX = /กล่อง|box|^bx$/i;
// These hold several boxes or bottles; the name rarely says how many.
const OUTER = /ลัง|carton|case|^ctn$|แพ[็๊]?ค|pack|^pk$|ห่อ|มัด/i;
const DOZEN = /โหล|dozen|^doz\.?$|^dz\.?$/i;
const SINGLE = /ขวด|หลอด|กระปุก|กระป๋อง|bottle|tube|^bot\.?$|^btl\.?$|^tub\.?$|jar|^can$/i;

export type PackGuess = {
  /** Our units in one unit of the bill. */
  factor: number;
  /** False when the names do not settle it and a person must check. */
  sure: boolean;
  /** When unsure, the other pack sizes the bill's name allows, smallest first. */
  options?: number[];
};

/**
 * How many of our units one unit on the bill holds: 1 box of "20x10s" is 20
 * of a product sold as "10s". Falls back to 1, marked unsure, whenever the
 * names leave room for doubt.
 */
export function guessPack(billName: string, billUnit: string, product: MatchProduct): PackGuess {
  const bill = parse(billName);
  const item = parse(product.name, product.strength);
  if (DOZEN.test(billUnit)) return { factor: 12, sure: !DOZEN.test(product.unit) };
  if (OUTER.test(billUnit)) {
    const boxes = bill.counts.length > 1 ? bill.counts[0] : bill.sizedOuter;
    return { factor: 1, sure: false, options: boxes && boxes > 1 ? [boxes] : [] };
  }

  if (bill.counts.length > 0) {
    const total = bill.counts.reduce((x, y) => x * y, 1);
    const inner = bill.counts[bill.counts.length - 1];
    const onePiece = STRIP.test(billUnit) ? inner : BOX.test(billUnit) ? total : null;
    const ours =
      product.piecesPerUnit ??
      (item.counts.length > 0 ? item.counts.reduce((x, y) => x * y, 1) : piecesFromPack(product.packSize));
    if (onePiece !== null && ours) {
      if (onePiece % ours === 0) return { factor: onePiece / ours, sure: true };
      return { factor: 1, sure: false };
    }
    if (onePiece !== null && BOX.test(billUnit) && bill.counts.length > 1) {
      // We sell strips but do not say how many tablets are in one.
      if (STRIP.test(product.unit)) return { factor: total / inner, sure: true };
      if (!BOX.test(product.unit)) return { factor: 1, sure: false, options: [total / inner, total] };
    }
    // Sold whole as well: same single count, or a unit that cannot be split.
    if (bill.counts.length === 1 && !ours) return { factor: 1, sure: BOX.test(product.unit) };
    return { factor: 1, sure: SINGLE.test(billUnit) };
  }
  if (bill.sizedOuter !== null && bill.sizedOuter > 1) {
    // "12x60ml": one bottle on the bill is one of ours; one box may be all 12.
    if (SINGLE.test(billUnit)) return { factor: 1, sure: true };
    if (BOX.test(billUnit) && item.sizedOuter === bill.sizedOuter) return { factor: 1, sure: true };
    return { factor: 1, sure: false, options: [bill.sizedOuter] };
  }
  return { factor: 1, sure: true };
}

function piecesFromPack(packSize?: string | null): number | null {
  const counts = packSize ? parse(packSize).counts : [];
  return counts.length > 0 ? counts.reduce((x, y) => x * y, 1) : null;
}

// ------------------------------------------------------------- remembering

/** A bill name reduced to what identifies it, as the key of a remembered match. */
export function nameKey(name: string): string {
  return withoutRemarks(normalizeText(name))
    .toLowerCase()
    .replace(/ราคาใหม่|แพ[็๊]?คใหม่|โฉมใหม่/g, "")
    .replace(/[^\p{L}\p{M}\p{N}%./]+/gu, " ")
    .trim()
    .slice(0, 200);
}

/** False when a row has neither a code nor a readable name, so nothing identifies it next time. */
export function canRemember(line: { code?: string | null; name: string }): boolean {
  return itemKey(line) !== "name:";
}

/** The key of a bill line: the supplier's product code when it has one, else its name. */
export function itemKey(line: { code?: string | null; name: string }): string {
  const code = codeKey(line.code);
  return code ? `code:${code.slice(0, 100)}` : `name:${nameKey(line.name)}`;
}

/** A code without spaces and the dots some bills print after it ("8850000000017.."). */
const codeKey = (code: string | null | undefined) =>
  (code ?? "").normalize("NFKC").toUpperCase().replace(/\s+/g, "").replace(/[.…]+$/, "");

/**
 * True when a row of free goods is the same item as a paid row. Without codes
 * to compare the names decide; one of them may be cut off at the column's edge.
 */
export function sameItem(
  a: { code?: string | null; name: string },
  b: { code?: string | null; name: string },
): boolean {
  if (codeKey(a.code) && codeKey(b.code)) return codeKey(a.code) === codeKey(b.code);
  const [short, long] = [nameKey(a.name), nameKey(b.name)].sort((x, y) => x.length - y.length);
  return short !== "" && (short === long || (short.length >= 15 && long.startsWith(short)));
}

/** What may be the row's barcode: printed as one, or used as the supplier's code. */
export function barcodesOf(line: { code?: string | null; barcode?: string | null }): string[] {
  return [line.barcode, line.code]
    .map((text) => codeKey(text).replace(/-/g, ""))
    .filter((digits) => /^\d{8,14}$/.test(digits));
}

/** The barcode for a new product: only a real one, so that a misread digit is not saved. */
export const barcodeOf = (line: Parameters<typeof barcodesOf>[0]): string | null =>
  barcodesOf(line).find((digits) => /^(?:\d{8}|\d{12,14})$/.test(digits) && hasCheckDigit(digits)) ?? null;

function hasCheckDigit(digits: string): boolean {
  const sum = [...digits].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

/** Same code, different pack: "box" and "strip" of one item are remembered apart. */
export function unitKey(unit: string | null | undefined): string {
  return (unit ?? "").normalize("NFKC").trim().toLowerCase().replace(/[.\s]+/g, "").slice(0, 50);
}

/** A company name without its legal form, spaces and punctuation. */
const companyKey = (name: string) =>
  normalizeText(name)
    .toLowerCase()
    .replace(
      /บริษัท|จำกัด|มหาชน|ห้างหุ้นส่วน|หจก|บจก|บมจ|สำนักงานใหญ่|\b(?:co|ltd|company|limited|public|plc|inc|head office)\b/g,
      "",
    )
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

// Says where a company is, not which one: "DKSH (Thailand)".
const PLACES = new Set(["thailand", "ประเทศไทย", "bangkok", "กรุงเทพ", "กรุงเทพฯ"]);

/**
 * Every way a company's name may be written: whole, without or only what is in
 * brackets, and its English and its Thai part. "Title Pharma (บริษัท ไตเติ้ล เภสัช
 * จำกัด)" is found by either name.
 */
function companyNames(name: string): string[] {
  const bracketed = [...name.matchAll(/[(（]([^)）]*)[)）]/g)].map((m) => m[1]);
  const parts = [name, name.replace(/[(（][^)）]*[)）]/g, " "), ...bracketed];
  const scripts = [name.replace(/[\u0E00-\u0E7F]+/g, " "), name.replace(/[a-z]+/gi, " ")];
  return [
    ...new Set([
      ...parts.map(companyKey).filter((key) => key.length >= 3),
      // One language's part alone must be long enough to mean something.
      ...scripts.map(companyKey).filter((key) => key.length >= 6),
    ]),
  ].filter((key) => !PLACES.has(key) && !/^\d+$/.test(key));
}

const taxNumber = (taxId: string | null) => {
  const digits = taxId?.replace(/\D/g, "") ?? "";
  return digits.length === 13 ? digits : null;
};

/**
 * The saved supplier a bill is from, by tax number, else by name. A shared word
 * is not enough ("Title Pharma" is not "Pharma"), and two different tax
 * numbers are two companies however alike their names.
 */
export function findSupplier<S extends { id: string; name: string; taxId: string | null }>(
  bill: { name: string | null; taxId: string | null },
  suppliers: S[],
): S | null {
  const taxId = taxNumber(bill.taxId);
  if (taxId) {
    const byTax = suppliers.find((s) => taxNumber(s.taxId) === taxId);
    if (byTax) return byTax;
  }
  const names = bill.name ? companyNames(bill.name) : [];
  if (names.length === 0) return null;
  let best: { supplier: S; score: number } | null = null;
  for (const supplier of suppliers) {
    if (taxId && taxNumber(supplier.taxId)) continue;
    for (const other of companyNames(supplier.name)) {
      for (const name of names) {
        const score = name === other ? 1 : diceSimilarity(pairsOf(name), pairsOf(other));
        if (score >= 0.85 && score > (best?.score ?? 0)) best = { supplier, score };
      }
    }
  }
  return best?.supplier ?? null;
}
