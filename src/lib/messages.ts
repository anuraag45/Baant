import { formatMoney } from './core/money';

export type NudgeLanguage = 'english' | 'hinglish';

/** A polite, short reminder message for WhatsApp. */
export function nudgeMessage(
  friendName: string,
  paise: number,
  household: string,
  language: NudgeLanguage,
): string {
  const amount = formatMoney(paise);
  if (language === 'hinglish') {
    return `Hi ${friendName}! ${household} ke hisaab mein tumhare ${amount} baaki hain. Jab convenient ho UPI kar dena, thanks! 🙏`;
  }
  return `Hi ${friendName}! Quick reminder: ${amount} is pending for ${household}. Send it over on UPI when you get a moment. Thanks! 🙏`;
}

/** wa.me link that works with or without a saved phone number. */
export function nudgeHref(phone: string | undefined, message: string): string {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits)
    ? `https://wa.me/91${digits}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
}
