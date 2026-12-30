/**
 * Keypad text <-> integer paise. The typed amount stays a string ("450.5"), and only whole
 * digit groups are parsed, so money never passes through a float.
 */

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back' | 'clear';

const MAX_INTEGER_DIGITS = 8;

export function keypadPress(current: string, key: KeypadKey | string): string {
  if (key === 'clear') {
    return '';
  }
  if (key === 'back') {
    return current.slice(0, -1);
  }
  if (key === '.') {
    if (current.includes('.')) {
      return current;
    }
    return current === '' ? '0.' : `${current}.`;
  }
  if (!/^[0-9]$/.test(key)) {
    return current;
  }
  const [whole = '', fraction] = current.split('.');
  if (fraction !== undefined) {
    return fraction.length >= 2 ? current : current + key;
  }
  if (whole === '0') {
    return key === '0' ? current : key;
  }
  return whole.length >= MAX_INTEGER_DIGITS ? current : current + key;
}

/** "450.5" -> 45050. Empty or invalid text gives 0. */
export function amountToPaise(text: string): number {
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!match) {
    return 0;
  }
  const whole = match[1] ? parseInt(match[1], 10) : 0;
  const fraction = (match[2] ?? '').padEnd(2, '0');
  return whole * 100 + (fraction ? parseInt(fraction, 10) : 0);
}

/** Paise -> editable text: 12050 -> "120.5". Used to prefill fields when editing. */
export function paiseToAmountText(paise: number): string {
  const whole = Math.trunc(paise / 100);
  const fraction = String(paise % 100).padStart(2, '0').replace(/0$/, '');
  return fraction === '' || fraction === '0' ? String(whole) : `${whole}.${fraction}`;
}

/** Shows what has been typed so far with Indian digit grouping, keeping a trailing dot. */
export function displayAmount(text: string): string {
  if (text === '') {
    return '0';
  }
  const [whole = '0', fraction] = text.split('.');
  const grouped = new Intl.NumberFormat('en-IN').format(parseInt(whole || '0', 10));
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}
