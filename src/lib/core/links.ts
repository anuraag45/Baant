const UPI_ID_PATTERN = /^[\w.-]{2,256}@[\w.-]{2,64}$/;
const INDIAN_MOBILE_PATTERN = /^[6-9]\d{9}$/;

/** Builds a upi://pay deep link with the amount prefilled. */
export function upiLink(vpa: string, name: string, amountPaise: number, note: string): string {
  if (!UPI_ID_PATTERN.test(vpa)) {
    throw new Error('Enter a valid UPI ID.');
  }
  const pa = encodeURIComponent(vpa).replaceAll('%40', '@');
  const pn = encodeURIComponent(name);
  const am = (amountPaise / 100).toFixed(2);
  const tn = encodeURIComponent(note.slice(0, 50));
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}

/** Builds a wa.me chat link for a 10-digit Indian mobile number. */
export function whatsappLink(phone: string, message: string): string {
  if (!INDIAN_MOBILE_PATTERN.test(phone)) {
    throw new Error('Enter a valid 10-digit Indian mobile number.');
  }
  return `https://wa.me/91${phone}?text=${encodeURIComponent(message)}`;
}
