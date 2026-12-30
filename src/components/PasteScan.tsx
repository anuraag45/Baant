'use client';

import { useRef, useState } from 'react';
import { parseText, scanReceipt } from '@/lib/ai/client';
import {
  describeDraft,
  draftAmount,
  draftTitle,
  failureMessage,
  resolveDraft,
  skippedNotice,
} from '@/lib/ai/draft';
import { downscaleToJpeg } from '@/lib/ai/image';
import { MAX_TEXT_CHARS } from '@/lib/ai/limits';
import type { ParsedDraft } from '@/lib/ai/types';
import { CATEGORY_META } from '@/lib/categories';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { Sheet } from './Sheet';

type View =
  | { kind: 'idle' }
  | { kind: 'loading'; label: string }
  | { kind: 'drafts'; drafts: ParsedDraft[]; notice: string | null; items: number }
  | { kind: 'failed'; message: string };

/**
 * "Paste or scan" inside Quick Add. Nothing is sent anywhere until the person taps a button.
 * The result is an editable draft: one tap adds it, or Edit opens it in the keypad form.
 */
export function PasteScan({
  onEdit,
  onAdd,
}: {
  onEdit: (draft: ParsedDraft) => void;
  /** Saves one draft. `last` is true when nothing else is waiting. Returns false if it could not be saved. */
  onAdd: (draft: ParsedDraft, last: boolean) => boolean;
}) {
  const { members, me, today } = useLedger();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [added, setAdded] = useState<number[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = view.kind === 'loading';

  const close = () => {
    setOpen(false);
    setView({ kind: 'idle' });
    setAdded([]);
  };

  const read = async () => {
    if (!text.trim() || busy) {
      return;
    }
    setAdded([]);
    setView({ kind: 'loading', label: 'Reading your message...' });
    const result = await parseText(text, {
      members: members.map((m) => m.name),
      ...(me ? { meName: me.name } : {}),
      today,
    });
    if (!result.ok) {
      setView({ kind: 'failed', message: failureMessage(result.reason, 'text') });
    } else if (result.data.drafts.length === 0) {
      setView({
        kind: 'failed',
        message: 'I could not find an expense in that. Money you received is not added. You can enter it yourself.',
      });
    } else {
      setView({
        kind: 'drafts',
        drafts: result.data.drafts,
        notice: result.data.aiSkipped ? skippedNotice(result.data.aiSkipped) : null,
        items: 0,
      });
    }
  };

  const scan = async (file: File | undefined) => {
    if (!file || busy) {
      return;
    }
    setAdded([]);
    setView({ kind: 'loading', label: 'Reading your receipt...' });
    let image;
    try {
      image = await downscaleToJpeg(file);
    } catch {
      setView({ kind: 'failed', message: 'I could not open that photo. Try another one, or enter it yourself.' });
      return;
    }
    const result = await scanReceipt(image, today);
    if (!result.ok) {
      const offline = typeof navigator !== 'undefined' && !navigator.onLine;
      setView({ kind: 'failed', message: failureMessage(offline ? 'offline' : result.reason, 'receipt') });
      return;
    }
    const { items, ...draft } = result.data.draft;
    setView({ kind: 'drafts', drafts: [draft], notice: null, items: items.length });
  };

  const add = (draft: ParsedDraft, index: number) => {
    if (view.kind !== 'drafts' || !me) {
      return;
    }
    const remaining = view.drafts.length - added.length - 1;
    if (onAdd(draft, remaining <= 0)) {
      setAdded((list) => [...list, index]);
      if (remaining <= 0) {
        close();
      }
    }
  };

  const edit = (draft: ParsedDraft) => {
    onEdit(draft);
    close();
  };

  const people = members.map((m) => ({ id: m.id, name: m.name }));

  return (
    <>
      <button type="button" className="chip" onClick={() => setOpen(true)}>
        <Icon name="plus" size={14} />
        Paste or scan
      </button>
      <Sheet open={open} onClose={close} title="Paste or scan" tall>
        <div className="space-y-4">
          <label className="block">
            <span className="label">Paste a message or UPI SMS</span>
            <textarea
              className="field min-h-28"
              value={text}
              maxLength={MAX_TEXT_CHARS}
              placeholder={'Paid 1,250 for Blinkit groceries, split with Riya and Sam'}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary flex-1 disabled:opacity-50"
              disabled={!text.trim() || busy}
              onClick={() => void read()}
            >
              Read it
            </button>
            <button type="button" className="btn-quiet flex-1 disabled:opacity-50" disabled={busy} onClick={() => fileRef.current?.click()}>
              Scan a receipt
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              tabIndex={-1}
              aria-label="Receipt photo"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void scan(file);
              }}
            />
          </div>
          <p className="text-xs text-muted">
            Messages are read on your phone first. A receipt photo is sent for reading only when you tap Scan.
          </p>

          <div aria-live="polite" aria-atomic="false">
            {view.kind === 'loading' && (
              <div className="space-y-3" role="status">
                <p className="text-sm font-semibold text-muted">{view.label}</p>
                <div className="skeleton h-24 w-full !rounded-card" />
              </div>
            )}
            {view.kind === 'failed' && (
              <div className="card space-y-3 p-4">
                <p className="font-semibold">Couldn&rsquo;t read that, enter manually</p>
                <p className="text-sm text-muted">{view.message}</p>
                <button type="button" className="btn-quiet" onClick={close}>
                  Enter it myself
                </button>
              </div>
            )}
            {view.kind === 'drafts' && (
              <ul className="space-y-3">
                {view.notice && <li className="text-sm font-medium text-muted">{view.notice}</li>}
                {view.drafts.map((draft, index) => {
                  const resolved = me ? resolveDraft(draft, people, me.id, today) : null;
                  const done = added.includes(index);
                  return (
                    <li key={index} className="card space-y-3 p-4">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="num font-display text-3xl font-semibold">{draftAmount(draft)}</p>
                        <p className="text-sm font-semibold text-muted">
                          <span aria-hidden="true">{CATEGORY_META[draft.categoryId].emoji}</span>{' '}
                          {CATEGORY_META[draft.categoryId].label}
                        </p>
                      </div>
                      <div>
                        <p className="font-semibold">{draftTitle(draft)}</p>
                        {resolved && me && (
                          <p className="text-sm text-muted">{describeDraft(resolved, people, me.id, today)}</p>
                        )}
                        {view.items > 0 && <p className="text-sm text-muted">{view.items} items on the receipt</p>}
                        {draft.confidence < 0.7 && (
                          <p className="mt-1 text-sm font-semibold text-owe">Please check the amount and details.</p>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="btn-primary flex-1 disabled:opacity-50"
                          disabled={done}
                          onClick={() => add(draft, index)}
                        >
                          {done ? 'Added' : `Add ${draftAmount(draft)}`}
                        </button>
                        <button type="button" className="btn-quiet" disabled={done} onClick={() => edit(draft)}>
                          Edit
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </Sheet>
    </>
  );
}
