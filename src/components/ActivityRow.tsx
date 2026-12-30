import { useRef, useState } from 'react';
import { CATEGORY_META } from '@/lib/categories';
import { formatMoney } from '@/lib/core/money';
import type { Member } from '@/lib/ledger/model';
import type { ActivityItem } from '@/lib/ledger/selectors';
import { Icon } from './Icon';
import { personName } from './people';

/** How long after a swipe the browser's follow-up click is still ignored. */
const SWIPE_CLICK_MS = 400;

/** One line of the ledger in plain words. Becomes a button when `onOpen` is given. */
export function ActivityRow({
  item,
  members,
  meId,
  onOpen,
  onDelete,
}: {
  item: ActivityItem;
  members: Member[];
  meId: string;
  onOpen?: () => void;
  /** Adds a Delete button and swipe-left to delete. The caller shows the Undo toast. */
  onDelete?: () => void;
}) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; width: number; horizontal: boolean | null } | null>(null);
  const swiped = useRef(false);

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
  const cls = 'flex min-w-0 flex-1 items-center gap-3 py-3';
  const main = onOpen ? (
    <button
      type="button"
      className={`${cls} tap`}
      onClick={(event) => {
        if (swiped.current) {
          swiped.current = false;
          event.preventDefault();
          return;
        }
        onOpen();
      }}
    >
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );

  if (!onDelete) {
    return onOpen ? <div className="flex w-full">{main}</div> : main;
  }

  const SWIPE_AT = 96;
  const reset = () => {
    drag.current = null;
    setDragging(false);
    setDx(0);
  };

  return (
    <div className="relative overflow-hidden">
      {dx < 0 && (
        <div
          aria-hidden="true"
          className="absolute inset-y-0 right-0 flex items-center gap-2 bg-owe px-5 font-semibold text-canvas"
          style={{ width: Math.max(-dx, 0) }}
        >
          <Icon name="trash" size={18} />
          {-dx > 80 ? 'Delete' : ''}
        </div>
      )}
      <div
        className={`relative flex w-full items-center bg-canvas ${dragging ? '' : 'transition-transform duration-200 motion-reduce:transition-none'}`}
        style={{ transform: dx ? `translateX(${dx}px)` : undefined, touchAction: 'pan-y' }}
        onPointerDown={(event) => {
          // A new press means any earlier swipe is over, so it cannot swallow this press's click.
          swiped.current = false;
          // Mouse users have the Delete button. Swiping is a touch and pen shortcut.
          if (event.pointerType === 'mouse') {
            return;
          }
          drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            width: event.currentTarget.getBoundingClientRect().width || window.innerWidth,
            horizontal: null,
          };
        }}
        onPointerMove={(event) => {
          const d = drag.current;
          if (!d || d.id !== event.pointerId) {
            return;
          }
          const moveX = event.clientX - d.x;
          const moveY = event.clientY - d.y;
          if (d.horizontal === null && Math.max(Math.abs(moveX), Math.abs(moveY)) > 8) {
            d.horizontal = Math.abs(moveX) > Math.abs(moveY);
            if (d.horizontal) {
              setDragging(true);
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }
          }
          if (d.horizontal) {
            setDx(Math.min(0, Math.max(moveX, -d.width)));
          }
        }}
        onPointerUp={(event) => {
          const d = drag.current;
          if (!d || d.id !== event.pointerId) {
            return;
          }
          const moved = event.clientX - d.x;
          const wasSwipe = d.horizontal === true;
          reset();
          if (wasSwipe) {
            swiped.current = true;
            // The click that ends a swipe arrives right away. If none comes, stop waiting for it.
            window.setTimeout(() => {
              swiped.current = false;
            }, SWIPE_CLICK_MS);
            if (-moved >= SWIPE_AT) {
              onDelete();
            }
          }
        }}
        onPointerCancel={reset}
      >
        {main}
        <button
          type="button"
          className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:text-owe"
          aria-label={`Delete ${title}`}
          onClick={onDelete}
        >
          <Icon name="trash" size={18} />
        </button>
      </div>
    </div>
  );
}
