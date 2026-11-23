/**
 * Chilean RUT validation and normalization (módulo 11).
 * Accepted shapes: "12.345.678-5", "12345678-5", "123456785", with a "K"
 * check digit in either case. Stored form: digits, a hyphen and the check
 * digit, with K uppercased ("12345678-5").
 */
const DOTTED = /^(\d{1,2})\.(\d{3})\.(\d{3})-?([\dkK])$/;
const PLAIN = /^(\d{7,8})-?([\dkK])$/;

export function computeCheckDigit(body: string): string {
  let sum = 0;
  let weight = 2;
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * weight;
    weight = weight === 7 ? 2 : weight + 1;
  }
  const remainder = 11 - (sum % 11);
  if (remainder === 11) return '0';
  if (remainder === 10) return 'K';
  return String(remainder);
}

/** Returns the normalized RUT, or null when the format or check digit is wrong. */
export function normalizeRut(input: string): string | null {
  const value = input.trim();
  let body: string;
  let digit: string;
  const dotted = DOTTED.exec(value);
  if (dotted) {
    body = `${dotted[1]}${dotted[2]}${dotted[3]}`;
    digit = dotted[4]!;
  } else {
    const plain = PLAIN.exec(value);
    if (!plain) return null;
    body = plain[1]!;
    digit = plain[2]!;
  }
  if (body.length < 7) return null;
  digit = digit.toUpperCase();
  return computeCheckDigit(body) === digit ? `${body}-${digit}` : null;
}
