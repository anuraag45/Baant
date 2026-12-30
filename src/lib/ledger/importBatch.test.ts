import { describe, expect, it } from 'vitest';
import { parseStatementCsv } from '../core/statementCsv';
import { HDFC_CSV } from '../core/statementFixtures';
import { draftsFromStatement } from '../core/statementImport';
import { addImportBatch, friendlyNote, planRows, selectedTotal } from './importBatch';
import { addMember, createHousehold } from './actions';
import { emptyState } from './model';

function flat() {
  const created = createHousehold(emptyState(), { name: 'Flat', myName: 'Aman' });
  const riya = addMember(created.state, { householdId: created.household.id, name: 'Riya' });
  return { state: riya.state, householdId: created.household.id, me: created.me!.id, riya: riya.member.id };
}

const drafts = () => draftsFromStatement(parseStatementCsv(HDFC_CSV).statement).drafts;

describe('friendlyNote', () => {
  it('pulls the merchant out of UPI narration', () => {
    expect(friendlyNote('UPI-SWIGGY-swiggy@icici-4012')).toBe('Swiggy');
    expect(friendlyNote('UPI-BESCOM ELECTRICITY-bescom@sbi-77')).toBe('Bescom Electricity');
    expect(friendlyNote('Rent for March')).toBe('Rent for March');
  });
});

describe('planRows', () => {
  it('pre-selects shared-looking rows and switches personal and person-to-person rows off', () => {
    const f = flat();
    const rows = planRows(f.state, f.householdId, drafts(), f.me);
    expect(rows.map((r) => [r.note, r.categoryId, r.include])).toEqual([
      ['Swiggy', 'food', true],
      ['Bescom Electricity', 'utilities', true],
      ['Rahul Sharma', 'other', false],
      ['Blinkit', 'groceries', true],
    ]);
    expect(selectedTotal(rows)).toBe(45_000 + 120_000 + 68_450);
  });
});

describe('addImportBatch', () => {
  it('adds only selected rows with source import and an importKey', () => {
    const f = flat();
    const rows = planRows(f.state, f.householdId, drafts(), f.me);
    const out = addImportBatch(f.state, f.householdId, rows);
    expect(out.added).toBe(3);
    expect(out.totalPaise).toBe(233_450);
    expect(out.state.expenses.every((e) => e.source === 'import' && e.importKey)).toBe(true);
    expect(out.state.expenses.map((e) => e.paidBy)).toEqual([f.me, f.me, f.me]);
  });

  it('honours edits to amount, payer and split', () => {
    const f = flat();
    const rows = planRows(f.state, f.householdId, drafts(), f.me);
    rows[0] = { ...rows[0]!, amountPaise: 50_000, paidBy: f.riya, splitIds: [f.me, f.riya] };
    const out = addImportBatch(f.state, f.householdId, rows.slice(0, 1));
    expect(out.state.expenses[0]).toMatchObject({ amountPaise: 50_000, paidBy: f.riya });
    expect(out.state.expenses[0]!.shares.map((s) => s.paise)).toEqual([25_000, 25_000]);
  });

  it('adds nothing when the same statement is imported again', () => {
    const f = flat();
    const first = addImportBatch(f.state, f.householdId, planRows(f.state, f.householdId, drafts(), f.me));
    const again = planRows(first.state, f.householdId, drafts(), f.me);
    expect(again.map((r) => r.alreadyAdded)).toEqual([true, true, false, true]);
    expect(again.map((r) => r.include)).toEqual([false, false, false, false]);
    expect(selectedTotal(again)).toBe(0);
    // Even if someone forces the rows on, they are not added twice.
    const forced = addImportBatch(first.state, f.householdId, again.map((r) => ({ ...r, include: true, alreadyAdded: false })));
    expect(forced.added).toBe(1);
    expect(forced.duplicates).toBe(3);
  });

  it('treats two identical lines on one day as two different expenses', () => {
    const f = flat();
    const csv = 'Date,Narration,Debit,Credit,Balance\n01/03/2025,Chai,20.00,,980.00\n01/03/2025,Chai,20.00,,960.00\n';
    const d = draftsFromStatement(parseStatementCsv(csv).statement).drafts;
    expect(new Set(d.map((x) => x.importKey)).size).toBe(2);
    expect(addImportBatch(f.state, f.householdId, planRows(f.state, f.householdId, d, f.me)).added).toBe(2);
  });

  it('keeps removed imports from blocking a re-import', () => {
    const f = flat();
    const first = addImportBatch(f.state, f.householdId, planRows(f.state, f.householdId, drafts(), f.me));
    const gone = { ...first.state, expenses: first.state.expenses.map((e) => ({ ...e, deletedAt: e.createdAt })) };
    expect(planRows(gone, f.householdId, drafts(), f.me).some((r) => r.alreadyAdded)).toBe(false);
  });

  it('fails as a whole on a bad row and leaves the state alone', () => {
    const f = flat();
    const rows = planRows(f.state, f.householdId, drafts(), f.me);
    rows[1] = { ...rows[1]!, amountPaise: 0 };
    expect(() => addImportBatch(f.state, f.householdId, rows)).toThrow();
    expect(f.state.expenses).toHaveLength(0);
  });
});
