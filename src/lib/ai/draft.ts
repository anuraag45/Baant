import { CATEGORY_META } from '@/lib/categories';
import { formatMoney } from '@/lib/core/money';
import type { CategoryId } from '@/lib/ledger/model';
import type { AiFailure, ParsedDraft, RouteFailure } from './types';

export type PersonRef = { id: string; name: string };

export type ResolvedDraft = {
  amountPaise: number;
  note: string;
  date: string;
  categoryId: CategoryId;
  paidBy: string;
  /** Member ids for an equal split. */
  splitIds: string[];
};

/** Turns names from the parser into member ids, with the same defaults as Quick Add. */
export function resolveDraft(draft: ParsedDraft, members: PersonRef[], meId: string, today: string): ResolvedDraft {
  const idOf = (name: string) => members.find((m) => m.name.toLowerCase() === name.toLowerCase())?.id;
  const paidBy = draft.payer && draft.payer !== 'me' ? (idOf(draft.payer) ?? meId) : meId;
  const named = draft.splitWith.map(idOf).filter((id): id is string => Boolean(id));
  const splitIds =
    named.length === 0 ? members.map((m) => m.id) : [...new Set([...named, paidBy, meId])];
  return {
    amountPaise: draft.amountPaise,
    note: draft.note,
    date: draft.date && draft.date <= today ? draft.date : today,
    categoryId: draft.categoryId,
    paidBy,
    splitIds,
  };
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });

/** One plain line under the amount, such as "Riya paid, split 3 ways, Today". */
export function describeDraft(resolved: ResolvedDraft, members: PersonRef[], meId: string, today: string): string {
  const payer = resolved.paidBy === meId ? 'You paid' : `${members.find((m) => m.id === resolved.paidBy)?.name ?? 'Someone'} paid`;
  const ways = resolved.splitIds.length === 1 ? 'for one person' : `split ${resolved.splitIds.length} ways`;
  let when = 'Today';
  if (resolved.date !== today) {
    const [y = 1970, m = 1, d = 1] = resolved.date.split('-').map(Number);
    when = DATE_FORMAT.format(new Date(y, m - 1, d));
  }
  return `${payer}, ${ways}, ${when}`;
}

export function draftTitle(draft: ParsedDraft): string {
  return draft.note || CATEGORY_META[draft.categoryId].label;
}

export function draftAmount(draft: ParsedDraft): string {
  return formatMoney(draft.amountPaise);
}

/** Friendly text for every way AI can be unavailable. No jargon, always a next step. */
export function failureMessage(reason: RouteFailure | 'offline', task: 'text' | 'receipt'): string {
  switch (reason) {
    case 'quota':
      return 'Smart reading is resting for now. Try again in a bit, or enter it yourself.';
    case 'timeout':
      return 'That took too long. Try again, or enter it yourself.';
    case 'too_large':
      return task === 'receipt'
        ? 'That photo is too big to read. Try a closer shot, or enter it yourself.'
        : 'That is a lot of text. Paste just the part with the amount.';
    case 'offline':
      return task === 'receipt'
        ? 'Scanning needs internet. You can enter it yourself for now.'
        : 'You are offline, so I read it on your phone only.';
    case 'no_key':
      return task === 'receipt'
        ? 'Receipt scanning is not switched on here. You can enter the amount yourself.'
        : 'Couldn\u2019t read that. You can enter it yourself, it only takes a moment.';
    default:
      return 'Couldn\u2019t read that. You can enter it yourself, it only takes a moment.';
  }
}

/** Shown above drafts that came from on-device reading because smart reading was skipped. */
export function skippedNotice(reason: AiFailure | 'offline'): string | null {
  switch (reason) {
    case 'offline':
      return 'You are offline, so I read it on your phone. Please check the details.';
    case 'quota':
      return 'Smart reading is resting, so I used on-device reading. Please check the details.';
    case 'no_key':
      return null;
    default:
      return 'Smart reading did not work this time, so I used on-device reading. Please check the details.';
  }
}
