import { nudgeHref } from './messages';

/** WhatsApp text and link for an invite. No phone number: the person picks the chat. */
export function inviteMessage(householdName: string, inviteUrl: string): string {
  return `Join ${householdName} on Baant. We split expenses and settle up on UPI there. Open this link and pick your name: ${inviteUrl}`;
}

export function inviteWhatsappHref(householdName: string, inviteUrl: string): string {
  return nudgeHref(undefined, inviteMessage(householdName, inviteUrl));
}
