/**
 * Text in one consistent form before it is compared. NFKC splits the Thai vowel
 * "ำ" into two characters, so "น้ำ" would no longer equal the "น้ำ" typed in a
 * word list or a product name; this puts it back together.
 */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, "$1\u0E33");
}
