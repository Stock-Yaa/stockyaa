/*
 * The 13-digit ID number social security files a person under: a Thai ID card
 * number, or the number given to a foreign worker. Client-safe.
 */

/** Spaces and dashes removed (cards print 1-2345-67890-12-1). */
export function normaliseNationalId(value: string): string {
  return value.replace(/[\s-]/g, "");
}

/**
 * Whether `value` (normalised) can be an ID number. Numbers from the civil
 * registry (first digit 1 to 8) end in a check digit, which catches a
 * mistyped one; other 13-digit numbers are accepted as they are.
 */
export function isNationalId(value: string): boolean {
  if (!/^\d{13}$/.test(value)) return false;
  if (value[0] === "0" || value[0] === "9") return true;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(value[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(value[12]);
}
