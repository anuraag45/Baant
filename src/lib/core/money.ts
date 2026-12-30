/** Money is always whole paise (integers). Rupees only appear at the input/display edge. */

export type CurrencySymbol = 'rupee' | 'rs' | 'none';

export type FormatMoneyOptions = {
  /** Prefix positive amounts with "+". */
  sign?: boolean;
  /** Which symbol to show. Defaults to the rupee sign. */
  symbol?: CurrencySymbol;
};

export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new Error('Enter a valid amount.');
  }
  const paise = Math.round((rupees + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(paise)) {
    throw new Error('Amount is too large.');
  }
  return paise;
}

export function formatMoney(paise: number, options: FormatMoneyOptions = {}): string {
  if (!Number.isSafeInteger(paise)) {
    throw new Error('Money must be stored as whole paise.');
  }
  const symbol = options.symbol ?? 'rupee';
  let sign = '';
  if (paise < 0) {
    sign = '\u2212';
  } else if (options.sign && paise > 0) {
    sign = '+';
  }
  const fractionDigits = paise % 100 ? 2 : 0;
  const rupees = Math.abs(paise) / 100;

  if (symbol === 'rupee') {
    const text = new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: 2,
    }).format(rupees);
    return sign + text;
  }

  const digits = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: 2,
  }).format(rupees);
  return sign + (symbol === 'rs' ? `Rs ${digits}` : digits);
}

const LAKH = 1e5;
const CRORE = 1e7;

function compactNumber(value: number): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
}

/** Compact lakh/crore display for big tiles, e.g. 4.5 L or 1.25 Cr. */
export function formatCompact(paise: number): string {
  const rupees = Math.abs(paise) / 100;
  const sign = paise < 0 ? '\u2212' : '';
  if (rupees >= CRORE) {
    return `${sign}\u20B9${compactNumber(rupees / CRORE)} Cr`;
  }
  if (rupees >= LAKH) {
    return `${sign}\u20B9${compactNumber(rupees / LAKH)} L`;
  }
  return formatMoney(paise);
}
