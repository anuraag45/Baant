import { CATEGORY_META } from '@/lib/categories';
import { formatMoney } from '@/lib/core/money';
import type { Member } from '@/lib/ledger/model';
import type { ActivityItem } from '@/lib/ledger/selectors';
import { Icon } from './Icon';
import { personName } from './people';

/** One line of the ledger in plain words. Becomes a button when `onOpen` is given. */
export function ActivityRow({
  item,
  members,
  meId,
  onOpen,
}: {
  item: ActivityItem;
  members: Member[];
  meId: string;
  onOpen?: () => void;
}) {
  const name = (id: string) => personName(members, id, meId);
  let icon: React.ReactNode;
  let title: string;
  let subtitle: string;
  let amount: number;
  let effect: { text: string; tone: 'get' | 'owe' | 'quiet' };

  if (item.type === 'expense') {
    const e = item.expense;
    const meta = CATEGORY_META[e.categoryId];
    const myShare = e.shares.find((s) => s.memberId === meId)?.paise ?? 0;
    const lent = (e.paidBy === meId ? e.amountPaise : 0) - myShare;
    icon = <span aria-hidden="true" className="text-xl">{meta.emoji}</span>;
    title = e.note || meta.label;
    subtitle = `${name(e.paidBy)} paid · split ${e.shares.filter((s) => s.paise > 0).length} ${
      e.shares.filter((s) => s.paise > 0).length === 1 ? 'way' : 'ways'
    }`;
    amount = e.amountPaise;
    effect =
      lent > 0
        ? { text: `you lent ${formatMoney(lent)}`, tone: 'get' }
        : lent < 0
          ? { text: `you owe ${formatMoney(-lent)}`, tone: 'owe' }
          : { text: 'not your share', tone: 'quiet' };
  } else {
    const s = item.settlement;
    icon = <Icon name="check" size={20} />;
    title = `${name(s.from)} paid ${name(s.to)}`;
    subtitle = `Settled by ${s.method === 'upi' ? 'UPI' : s.method === 'cash' ? 'cash' : 'other means'}`;
    amount = s.paise;
    effect = { text: 'settled up', tone: 'quiet' };
  }

  const body = (
    <>
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sunken">{icon}</span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate font-semibold">{title}</span>
        <span className="block truncate text-sm text-muted">{subtitle}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="num block font-semibold">{formatMoney(amount)}</span>
        <span
          className={`block text-xs font-semibold ${
            effect.tone === 'get' ? 'text-get' : effect.tone === 'owe' ? 'text-owe' : 'text-muted'
          }`}
        >
          {effect.text}
        </span>
      </span>
    </>
  );
  const cls = 'flex w-full items-center gap-3 py-3';
  return onOpen ? (
    <button type="button" className={`${cls} tap`} onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
