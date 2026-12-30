/** Turns decimal text such as "1,250.50" into integer paise without touching floats. */

const MULTIPLIERS: Record<string, number> = {
  k: 1000,
  lakh: 100000,
  lac: 100000,
  lacs: 100000,
  lakhs: 100000,
};

/** Largest amount we accept for one expense: Rs 1 crore. */
export const MAX_PAISE = 10_000_000 * 100;

export function decimalTextToPaise(text: string, suffix?: string): number | null {
  const clean = text.replace(/,/g, '').trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(clean);
  if (!match) {
    return null;
  }
  const multiplier = suffix ? (MULTIPLIERS[suffix.toLowerCase()] ?? 1) : 1;
  const whole = parseInt(match[1] ?? '0', 10);
  const fraction = match[2] ?? '';
  const scale = 10 ** fraction.length;
  const fractionInt = fraction ? parseInt(fraction, 10) : 0;
  // paise = (whole + fraction/scale) * multiplier * 100, rounded half up, all in integers.
  const numerator = (whole * scale + fractionInt) * multiplier * 100;
  const paise = Math.floor((numerator * 2 + scale) / (scale * 2));
  if (!Number.isSafeInteger(paise) || paise <= 0 || paise > MAX_PAISE) {
    return null;
  }
  return paise;
}
