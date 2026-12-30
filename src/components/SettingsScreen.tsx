'use client';

import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { amountToPaise } from '@/lib/amount';
import { addMember, quickIou } from '@/lib/ledger/actions';
import { memberRemovalBlock, removeMember, renameHousehold, restoreMember, updateMemberContact } from '@/lib/ledger/manage';
import { browserEngine } from '@/lib/ledger/syncBrowser';
import { clearConflicts } from '@/lib/ledger/conflicts';
import { eraseState, validateState } from '@/lib/ledger/store';
import { downloadText, ledgerCsv } from '@/lib/export';
import { getPrefs, getServerPrefs, setPrefs, subscribePrefs, type Theme } from '@/lib/prefs';
import type { Member } from '@/lib/ledger/model';
import { Icon } from './Icon';
import { NotificationsSection } from './NotificationsSection';
import { useLedger } from './LedgerProvider';
import { PageHeader } from './PageHeader';
import { personName } from './people';
import { Sheet } from './Sheet';
import { ShareSection } from './ShareSection';

export const ERASE_WORD = 'ERASE';

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="mt-8" aria-label={title}>
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function SettingsScreen() {
  const { state, household, members, allMembers, me, today, commit, notify } = useLedger();
  const prefs = useSyncExternalStore(subscribePrefs, getPrefs, getServerPrefs);
  const [houseName, setHouseName] = useState(household?.name ?? '');
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [newPerson, setNewPerson] = useState('');
  const [personError, setPersonError] = useState('');
  const [iouFriend, setIouFriend] = useState('');
  const [iouAmount, setIouAmount] = useState('');
  const [iouDirection, setIouDirection] = useState<'lent' | 'borrowed'>('lent');
  const [iouError, setIouError] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [restoreError, setRestoreError] = useState('');

  if (!household || !me) {
    return null;
  }

  const saveName = () => {
    try {
      if (houseName.trim() !== household.name) {
        commit((s) => renameHousehold(s, household.id, houseName), `Renamed to ${houseName.trim()}.`);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not rename.', 'error');
    }
  };

  const addPerson = () => {
    try {
      const name = newPerson.trim();
      commit((s) => addMember(s, { householdId: household.id, name }).state, `${name} joined ${household.name}.`);
      setNewPerson('');
      setPersonError('');
    } catch (e) {
      setPersonError(e instanceof Error ? e.message : 'Could not add that person.');
    }
  };

  const addIou = () => {
    try {
      const paise = amountToPaise(iouAmount);
      const friend = iouFriend.trim();
      commit(
        (s) =>
          quickIou(s, {
            myName: me.name,
            friendName: friend,
            amountPaise: paise,
            direction: iouDirection,
            date: today,
          }).state,
        iouDirection === 'lent' ? `Noted: ${friend} owes you.` : `Noted: you owe ${friend}.`,
      );
      setIouFriend('');
      setIouAmount('');
      setIouError('');
    } catch (e) {
      setIouError(e instanceof Error ? e.message : 'Could not save that.');
    }
  };

  const restore = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    try {
      const data = validateState(JSON.parse(await file.text()));
      commit(() => data, 'Backup restored.');
      setRestoreError('');
    } catch (e) {
      setRestoreError(
        e instanceof Error ? `That file did not work: ${e.message}` : 'That file did not work.',
      );
    }
  };

  const erase = () => {
    // Forget the device token and cursor first. The shared copy stays for flatmates.
    void browserEngine().stopSharing();
    eraseState();
    clearConflicts();
    try {
      localStorage.removeItem('baant:onboarding');
      sessionStorage.removeItem('baant:add-draft');
    } catch {
      // Nothing else to clear.
    }
  };

  return (
    <>
      <PageHeader title="Settings" back="/" />

      <Section title="Household">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            saveName();
          }}
        >
          <label className="flex-1">
            <span className="sr-only">Household name</span>
            <input className="field" value={houseName} onChange={(e) => setHouseName(e.target.value)} />
          </label>
          <button type="submit" className="btn-quiet">
            Save
          </button>
        </form>
      </Section>

      <Section title="People" hint="Add a UPI ID so Settle opens the right payment. A phone number makes Nudge go straight to their chat.">
        <ul className="divide-y divide-line">
          {members.map((m) => (
            <li key={m.id}>
              <button type="button" className="tap flex w-full items-center justify-between gap-3 py-3 text-left" onClick={() => setEditingMember(m)}>
                <span>
                  <span className="block font-semibold">{personName(members, m.id, me.id)}{m.id === me.id ? ` (${m.name})` : ''}</span>
                  <span className="block text-sm text-muted">{m.upiId ?? 'No UPI ID yet'}</span>
                </span>
                <Icon name="chevron" size={16} />
              </button>
            </li>
          ))}
        </ul>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addPerson();
          }}
        >
          <label className="flex-1">
            <span className="sr-only">New person&apos;s name</span>
            <input
              className="field"
              placeholder="Add a flatmate"
              value={newPerson}
              onChange={(e) => {
                setPersonError('');
                setNewPerson(e.target.value);
              }}
            />
          </label>
          <button type="submit" className="btn-primary" disabled={!newPerson.trim()}>
            Add
          </button>
        </form>
        <p role="alert" className="mt-1 min-h-5 text-sm font-semibold text-owe">
          {personError}
        </p>
        {allMembers.some((m) => m.deletedAt) && (
          <div className="mt-2">
            <p className="label">Removed</p>
            <ul className="divide-y divide-line">
              {allMembers
                .filter((m) => m.deletedAt)
                .map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-1">
                    <span className="min-w-0 truncate text-muted">{m.name}</span>
                    <button
                      type="button"
                      className="btn-text shrink-0"
                      aria-label={`Add ${m.name} back`}
                      onClick={() => {
                        try {
                          commit((s) => restoreMember(s, m.id), `${m.name} is back. Send a new invite if they use the app.`);
                        } catch (e) {
                          notify(e instanceof Error ? e.message : 'Could not add them back.', 'error');
                        }
                      }}
                    >
                      <Icon name="undo" size={16} /> Add back
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </Section>

      <ShareSection />

      <NotificationsSection />

      <Section title="Appearance">
        <div role="group" aria-label="Theme" className="flex gap-2">
          {(['system', 'light', 'dark'] as Theme[]).map((t) => (
            <button key={t} type="button" className="chip flex-1 justify-center capitalize" aria-pressed={prefs.theme === t} onClick={() => setPrefs({ theme: t })}>
              {t}
            </button>
          ))}
        </div>
        <p className="label mt-4">Language (screens and nudges)</p>
        <div role="group" aria-label="Language" className="flex gap-2">
          {(
            [
              ['english', 'English'],
              ['hinglish', 'Hinglish'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" className="chip flex-1 justify-center" aria-pressed={prefs.nudgeLanguage === id} onClick={() => setPrefs({ nudgeLanguage: id })}>
              {label}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Friend IOU" hint="A private two-person tab for someone outside the flat. No interest, part payments allowed.">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            addIou();
          }}
        >
          <div role="group" aria-label="Who owes whom" className="flex gap-2">
            <button type="button" className="chip flex-1 justify-center" aria-pressed={iouDirection === 'lent'} onClick={() => setIouDirection('lent')}>
              I lent
            </button>
            <button type="button" className="chip flex-1 justify-center" aria-pressed={iouDirection === 'borrowed'} onClick={() => setIouDirection('borrowed')}>
              I borrowed
            </button>
          </div>
          <label className="block">
            <span className="label">Friend</span>
            <input className="field" value={iouFriend} placeholder="Karan" onChange={(e) => { setIouError(''); setIouFriend(e.target.value); }} />
          </label>
          <label className="block">
            <span className="label">Amount in rupees</span>
            <input className="field num" inputMode="decimal" value={iouAmount} placeholder="500" onChange={(e) => { setIouError(''); setIouAmount(e.target.value.replace(/[^\d.]/g, '')); }} />
          </label>
          <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
            {iouError}
          </p>
          <button type="submit" className="btn-primary w-full" disabled={!iouFriend.trim() || amountToPaise(iouAmount) === 0}>
            Save IOU
          </button>
        </form>
      </Section>

      <Section title="Your data" hint="Everything lives on this phone. Back it up before switching phones.">
        <div className="grid gap-2">
          <Link href="/import" className="btn-quiet">
            <Icon name="upload" size={18} /> Import a bank statement
          </Link>
          <button type="button" className="btn-quiet" onClick={() => downloadText(`baant-${today}.csv`, ledgerCsv(state, household.id), 'text/csv;charset=utf-8')}>
            <Icon name="download" size={18} /> Export spreadsheet (CSV)
          </button>
          <button type="button" className="btn-quiet" onClick={() => downloadText(`baant-backup-${today}.json`, JSON.stringify(state), 'application/json')}>
            <Icon name="download" size={18} /> Download backup (JSON)
          </button>
          <label className="btn-quiet cursor-pointer focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2">
            <Icon name="upload" size={18} /> Restore from backup
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { void restore(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        <p role="alert" className="mt-2 min-h-5 text-sm font-semibold text-owe">
          {restoreError}
        </p>
      </Section>

      <Section title="Erase everything" hint="This cannot be undone on this phone. If you share with flatmates, their copy stays as it is and you leave the household.">
        <label className="block">
          <span className="label">Type {ERASE_WORD} to confirm</span>
          <input className="field" value={confirmText} autoComplete="off" onChange={(e) => setConfirmText(e.target.value)} />
        </label>
        <button type="button" className="btn-quiet mt-3 w-full !border-owe !text-owe disabled:opacity-40" disabled={confirmText !== ERASE_WORD} onClick={erase}>
          <Icon name="trash" size={18} /> Erase all data on this phone
        </button>
      </Section>

      <MemberSheet member={editingMember} onClose={() => setEditingMember(null)} />
      <p className="mt-10 text-center text-sm text-muted">Baant · बाँट. Made for shared flats.</p>
    </>
  );
}

function MemberSheet({ member, onClose }: { member: Member | null; onClose: () => void }) {
  return (
    <Sheet open={member !== null} onClose={onClose} title={member ? member.name : 'Person'}>
      {member && <MemberForm key={member.id} member={member} onClose={onClose} />}
    </Sheet>
  );
}

function MemberForm({ member, onClose }: { member: Member; onClose: () => void }) {
  const { commit, state } = useLedger();
  const [upiId, setUpiId] = useState(member.upiId ?? '');
  const [phone, setPhone] = useState(member.phone ?? '');
  const [error, setError] = useState('');
  const block = memberRemovalBlock(state, member.id);
  return (
    <>
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          commit((s) => updateMemberContact(s, member.id, { upiId, phone }), `Saved ${member.name}.`);
          onClose();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not save.');
        }
      }}
    >
      <label className="block">
        <span className="label">UPI ID</span>
        <input className="field" value={upiId} data-autofocus placeholder="riya@okhdfcbank" autoCapitalize="none" autoComplete="off" onChange={(e) => { setError(''); setUpiId(e.target.value); }} />
      </label>
      <label className="block">
        <span className="label">Mobile number (for WhatsApp nudges)</span>
        <input className="field" inputMode="tel" value={phone} placeholder="98765 43210" onChange={(e) => { setError(''); setPhone(e.target.value); }} />
      </label>
      <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
        {error}
      </p>
      <button type="submit" className="btn-primary w-full !py-4 text-lg">
        Save
      </button>
    </form>
    <div className="mt-6 border-t border-line pt-4">
      <p className="font-semibold">Remove from household</p>
      {block ? (
        <>
          <p className="mt-1 text-sm text-muted" role="status">
            {block.message}
          </p>
          {block.settleFirst && (
            <Link href="/" className="btn-quiet mt-3 w-full" onClick={onClose}>
              Settle first
            </Link>
          )}
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            {member.name} is settled up. Their past expenses stay in the history, and their phone is signed out.
          </p>
          <button
            type="button"
            className="btn-quiet mt-3 w-full !text-owe"
            onClick={() => {
              commit((s) => removeMember(s, member.id), `Removed ${member.name}.`);
              onClose();
            }}
          >
            <Icon name="trash" size={18} /> Remove {member.name}
          </button>
        </>
      )}
    </div>
    </>
  );
}
