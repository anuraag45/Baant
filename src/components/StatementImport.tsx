'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { CATEGORY_META } from '@/lib/categories';
import { formatDate } from '@/lib/core/dates';
import { formatMoney } from '@/lib/core/money';
import { MAX_STATEMENT_CHARS, parseStatementCsv, StatementParseError } from '@/lib/core/statementCsv';
import { SAMPLE_CSV } from '@/lib/core/statementFixtures';
import { draftsFromStatement } from '@/lib/core/statementImport';
import { downloadText } from '@/lib/export';
import {
  addImportBatch,
  isSharedLooking,
  planRows,
  selectedRows,
  selectedTotal,
  type ImportRow,
} from '@/lib/ledger/importBatch';
import { CATEGORY_IDS, type CategoryId } from '@/lib/ledger/model';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';

type UiRow = ImportRow & { amountText: string; choose: boolean; open: boolean };

type Stage =
  | { kind: 'input' }
  | { kind: 'preview'; rows: UiRow[]; verified: boolean; credits: number; transfers: number }
  | { kind: 'done'; added: number; totalPaise: number };

function rupeesText(paise: number): string {
  return (paise / 100).toFixed(2).replace(/\.00$/, '');
}

/** Whole paise from what the person typed, or null when it is not a usable amount. */
function parseRupees(text: string): number | null {
  const clean = text.replace(/[,\s₹]/g, '');
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) {
    return null;
  }
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
    reader.readAsText(file);
  });
}

function friendlyError(error: unknown): string {
  if (error instanceof StatementParseError) {
    return error.message;
  }
  const text = error instanceof Error ? error.message : '';
  if (/reconcile|count is incorrect/i.test(text)) {
    return 'The balances in this file do not add up, so I cannot trust the amounts. Try downloading it again, or enter the expenses manually.';
  }
  return 'I could not read that as a bank statement. You can enter the expenses manually.';
}

export function StatementImport() {
  const { state, household, members, me, commit } = useLedger();
  const [stage, setStage] = useState<Stage>({ kind: 'input' });
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => (stage.kind === 'preview' ? stage.rows : []), [stage]);
  const total = useMemo(() => selectedTotal(rows), [rows]);

  if (!household || !me) {
    return null;
  }
  const meId = me.id;

  const read = (source: string) => {
    setError(null);
    try {
      const parsed = parseStatementCsv(source);
      const result = draftsFromStatement(parsed.statement);
      const planned = planRows(state, household.id, result.drafts, meId).map<UiRow>((r) => ({
        ...r,
        amountText: rupeesText(r.amountPaise),
        choose: false,
        open: false,
      }));
      setStage({
        kind: 'preview',
        rows: planned,
        verified: parsed.verified,
        credits: result.skippedCredits,
        transfers: result.skippedTransfers,
      });
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  const chooseFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    if (file.size > MAX_STATEMENT_CHARS) {
      setError('That file is too big. Try one month at a time.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const content = await readFile(file);
      setText(content);
      read(content);
    } catch {
      setError('I could not open that file. Try pasting the text instead.');
    } finally {
      setBusy(false);
    }
  };

  const patch = (key: string, change: Partial<UiRow>) => {
    if (stage.kind !== 'preview') {
      return;
    }
    setStage({ ...stage, rows: stage.rows.map((r) => (r.importKey === key ? { ...r, ...change } : r)) });
  };

  const patchAll = (change: (r: UiRow) => Partial<UiRow>) => {
    if (stage.kind !== 'preview') {
      return;
    }
    setStage({ ...stage, rows: stage.rows.map((r) => (r.alreadyAdded ? r : { ...r, ...change(r) })) });
  };

  const rowProblem = (r: UiRow): string | null => {
    if (parseRupees(r.amountText) === null) {
      return 'Enter an amount above zero.';
    }
    if (r.choose && r.splitIds.length === 0) {
      return 'Pick at least one person.';
    }
    return null;
  };

  const problems = rows.filter((r) => r.include && !r.alreadyAdded && rowProblem(r));
  const chosen = selectedRows(rows);
  const fresh = rows.filter((r) => !r.alreadyAdded).length;
  const already = rows.length - fresh;

  const confirm = () => {
    if (stage.kind !== 'preview' || chosen.length === 0 || problems.length > 0) {
      return;
    }
    const final: ImportRow[] = stage.rows.map((r) => ({
      importKey: r.importKey,
      date: r.date,
      note: r.note,
      amountPaise: parseRupees(r.amountText) ?? r.amountPaise,
      categoryId: r.categoryId,
      include: r.include,
      paidBy: r.paidBy,
      splitIds: r.choose ? r.splitIds : [],
      alreadyAdded: r.alreadyAdded,
      upi: r.upi,
    }));
    let preview;
    try {
      preview = addImportBatch(state, household.id, final);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add those.');
      return;
    }
    const { added, totalPaise } = preview;
    if (added === 0) {
      setError('Nothing new to add. Those are already in your expenses.');
      return;
    }
    // One commit, so one Undo toast takes the whole batch back.
    commit(
      (s) => addImportBatch(s, household.id, final).state,
      `Added ${added} ${added === 1 ? 'expense' : 'expenses'}, ${formatMoney(totalPaise)}.`,
    );
    setStage({ kind: 'done', added, totalPaise });
  };

  if (stage.kind === 'done') {
    return (
      <div className="card space-y-3 p-5" role="status">
        <p className="font-display text-xl font-semibold">
          Added {stage.added} {stage.added === 1 ? 'expense' : 'expenses'}
        </p>
        <p className="text-muted">
          {formatMoney(stage.totalPaise)} in total. Tap Undo on the message below to take the whole import back.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/activity" className="btn-primary">
            See activity
          </Link>
          <button
            type="button"
            className="btn-quiet"
            onClick={() => {
              setText('');
              setStage({ kind: 'input' });
            }}
          >
            Import another
          </button>
        </div>
      </div>
    );
  }

  if (stage.kind === 'input') {
    return (
      <div className="space-y-4">
        <label className="block">
          <span className="label">Paste your statement (CSV text)</span>
          <textarea
            className="field min-h-36 font-mono text-sm"
            value={text}
            maxLength={MAX_STATEMENT_CHARS}
            placeholder={'Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance\n01/03/2025,UPI-SWIGGY,450.00,,99550.00'}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            disabled={busy}
          />
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-primary flex-1 disabled:opacity-50"
            disabled={!text.trim() || busy}
            onClick={() => read(text)}
          >
            Read statement
          </button>
          <button type="button" className="btn-quiet flex-1 disabled:opacity-50" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={18} /> Choose .csv
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            tabIndex={-1}
            aria-label="Statement file (.csv)"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void chooseFile(file);
            }}
          />
        </div>

        <div aria-live="polite">
          {busy && (
            <div className="space-y-2" role="status">
              <p className="text-sm font-semibold text-muted">Reading your file...</p>
              <div className="skeleton h-16 w-full !rounded-card" />
            </div>
          )}
          {error && (
            <div role="alert" className="card space-y-3 p-4">
              <p className="font-semibold">Couldn&rsquo;t use that statement</p>
              <p className="text-sm text-muted">{error}</p>
              <Link href="/add" className="btn-quiet">
                Enter expenses manually
              </Link>
            </div>
          )}
        </div>

        <p className="text-sm text-muted">
          <Icon name="check" size={14} className="mr-1 inline" />
          Your statement stays on this phone. It is read here and never uploaded or sent to AI.
        </p>
        <button
          type="button"
          className="btn-text"
          onClick={() => downloadText('baant-sample-statement.csv', SAMPLE_CSV, 'text/csv;charset=utf-8')}
        >
          <Icon name="download" size={16} /> Download a sample CSV
        </button>
        <p className="text-xs text-muted">
          Works with HDFC, ICICI, SBI and similar bank CSVs, and UPI app exports. Only money you paid out is shown. Salary and other
          credits are left out.
        </p>
      </div>
    );
  }

  const noNew = fresh === 0 || (already > 0 && chosen.length === 0);

  return (
    <div className="space-y-4 pb-28">
      {rows.length === 0 ? (
        <div className="card space-y-3 p-5" role="status">
          <p className="font-display text-lg font-semibold">No spending in this file</p>
          <p className="text-muted">I only found money coming in. Nothing to add.</p>
          <button type="button" className="btn-quiet" onClick={() => setStage({ kind: 'input' })}>
            Try another file
          </button>
        </div>
      ) : (
        <>
          <div className="card space-y-1 p-4" role="status">
            {noNew ? (
              <>
                <p className="font-semibold">Already added</p>
                <p className="text-sm text-muted">These are already in your expenses, so nothing new is switched on. Re-importing never adds a line twice.</p>
              </>
            ) : (
              <>
                <p className="font-semibold">
                  Found {rows.length} {rows.length === 1 ? 'payment' : 'payments'}
                  {already > 0 ? `, ${already} already added` : ''}
                </p>
                <p className="text-sm text-muted">
                  Switch off anything that is just yours. Shop and bill payments that look shared are already on.
                </p>
              </>
            )}
            {!stage.verified && (
              <p className="text-sm font-semibold text-owe">
                This file has no balances, so I could not double check it. Look through each amount.
              </p>
            )}
          </div>

          {fresh > 0 && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="chip"
                onClick={() => patchAll((r) => ({ include: isSharedLooking(r) }))}
              >
                Select all shared-looking
              </button>
              <button type="button" className="chip" onClick={() => patchAll(() => ({ include: false }))}>
                Clear all
              </button>
            </div>
          )}

          <ul className="space-y-3">
            {rows.map((r) => {
              const id = r.importKey.replace(/[^A-Za-z0-9]/g, '');
              const problem = r.include && !r.alreadyAdded ? rowProblem(r) : null;
              return (
                <li key={r.importKey} className={`card space-y-3 p-4 ${r.alreadyAdded ? 'opacity-70' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{r.note}</p>
                      <p className="text-sm text-muted">
                        {formatDate(r.date)} <span aria-hidden="true">{CATEGORY_META[r.categoryId].emoji}</span>{' '}
                        {CATEGORY_META[r.categoryId].label}
                      </p>
                    </div>
                    <p className="num font-display text-xl font-semibold">{formatMoney(parseRupees(r.amountText) ?? r.amountPaise)}</p>
                  </div>

                  {r.alreadyAdded ? (
                    <p className="text-sm font-semibold text-accent-ink">Already added</p>
                  ) : (
                    <>
                      <div role="group" aria-label={`${r.note}, ${formatMoney(r.amountPaise)}`} className="flex gap-2">
                        <button
                          type="button"
                          className="chip flex-1 justify-center"
                          aria-pressed={r.include}
                          onClick={() => patch(r.importKey, { include: true })}
                        >
                          Shared
                        </button>
                        <button
                          type="button"
                          className="chip flex-1 justify-center"
                          aria-pressed={!r.include}
                          onClick={() => patch(r.importKey, { include: false })}
                        >
                          Mine only
                        </button>
                        <button
                          type="button"
                          className="btn-text"
                          aria-expanded={r.open}
                          aria-controls={`edit-${id}`}
                          aria-label={`${r.open ? 'Hide details' : 'Edit details'} for ${r.note}`}
                          onClick={() => patch(r.importKey, { open: !r.open })}
                        >
                          {r.open ? 'Done' : 'Edit'}
                        </button>
                      </div>
                      {problem && (
                        <p role="alert" className="text-sm font-semibold text-owe">
                          {problem}
                        </p>
                      )}

                      {r.open && (
                        <div id={`edit-${id}`} className="space-y-3 border-t border-line pt-3">
                          <label className="block" htmlFor={`note-${id}`}>
                            <span className="label">Note</span>
                            <input
                              id={`note-${id}`}
                              className="field"
                              value={r.note}
                              maxLength={200}
                              onChange={(e) => patch(r.importKey, { note: e.target.value })}
                            />
                          </label>
                          <div className="grid grid-cols-2 gap-3">
                            <label className="block" htmlFor={`amount-${id}`}>
                              <span className="label">Amount (₹)</span>
                              <input
                                id={`amount-${id}`}
                                className="field num"
                                inputMode="decimal"
                                value={r.amountText}
                                aria-invalid={parseRupees(r.amountText) === null}
                                onChange={(e) => patch(r.importKey, { amountText: e.target.value })}
                              />
                            </label>
                            <label className="block" htmlFor={`cat-${id}`}>
                              <span className="label">Category</span>
                              <select
                                id={`cat-${id}`}
                                className="field"
                                value={r.categoryId}
                                onChange={(e) => patch(r.importKey, { categoryId: e.target.value as CategoryId })}
                              >
                                {CATEGORY_IDS.map((c) => (
                                  <option key={c} value={c}>
                                    {CATEGORY_META[c].label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <div role="group" aria-label={`Paid by for ${r.note}`}>
                            <p className="label">Paid by</p>
                            <div className="flex flex-wrap gap-2">
                              {members.map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  className="chip"
                                  aria-pressed={r.paidBy === m.id}
                                  onClick={() => patch(r.importKey, { paidBy: m.id })}
                                >
                                  {m.id === meId ? 'You' : m.name}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div role="group" aria-label={`Split with for ${r.note}`}>
                            <p className="label">Split with</p>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                className="chip"
                                aria-pressed={!r.choose}
                                onClick={() => patch(r.importKey, { choose: false, splitIds: [] })}
                              >
                                Everyone
                              </button>
                              {members.map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  className="chip"
                                  aria-pressed={r.choose && r.splitIds.includes(m.id)}
                                  onClick={() =>
                                    patch(r.importKey, {
                                      choose: true,
                                      splitIds: r.splitIds.includes(m.id)
                                        ? r.splitIds.filter((x) => x !== m.id)
                                        : [...r.splitIds, m.id],
                                    })
                                  }
                                >
                                  {m.id === meId ? 'You' : m.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>

          <p className="text-xs text-muted">
            {stage.credits + stage.transfers > 0
              ? `${stage.credits + stage.transfers} ${stage.credits + stage.transfers === 1 ? 'payment' : 'payments'} received or moved between your own accounts left out. `
              : ''}
            Paid by You means it came from your account.
          </p>
        </>
      )}

      {error && (
        <p role="alert" className="text-sm font-semibold text-owe">
          {error}
        </p>
      )}

      {rows.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-[480px] px-4">
          <div className="card flex items-center gap-3 p-3">
            <p className="num flex-1 text-sm font-semibold" aria-live="polite" aria-atomic="true">
              {chosen.length} selected, {formatMoney(total)}
            </p>
            <button
              type="button"
              className="btn-primary disabled:opacity-50"
              disabled={chosen.length === 0 || problems.length > 0}
              onClick={confirm}
            >
              Add {chosen.length} {chosen.length === 1 ? 'expense' : 'expenses'}
            </button>
          </div>
        </div>
      )}

      <button type="button" className="btn-text" onClick={() => setStage({ kind: 'input' })}>
        Use a different file
      </button>
    </div>
  );
}
