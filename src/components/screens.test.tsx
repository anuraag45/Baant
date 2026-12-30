// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityScreen } from '@/components/ActivityScreen';
import { ExpenseComposer } from '@/components/ExpenseComposer';
import { HomeScreen } from '@/components/HomeScreen';
import { PersonScreen } from '@/components/PersonScreen';
import { addSettlement } from '@/lib/ledger/actions';
import { setPrefs } from '@/lib/prefs';
import { addConflicts, clearConflicts } from '@/lib/ledger/conflicts';
import { getState } from '@/lib/ledger/store';
import { renderInLedger, resetStore, seedFlat, spend, TODAY } from '@/test/helpers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

beforeEach(() => {
  resetStore();
});

const press = (digits: string) => {
  for (const d of digits) {
    fireEvent.click(screen.getByRole('button', { name: d === '.' ? 'Decimal point' : d }));
  }
};

describe('Quick Add', () => {
  it('shows the live share preview and saves in one tap', () => {
    const flat = seedFlat();
    const onDone = vi.fn();
    renderInLedger(<ExpenseComposer onDone={onDone} />);

    expect(screen.getByRole('button', { name: /enter an amount/i })).toBeDisabled();
    press('450');
    expect(screen.getByTestId('share-preview')).toHaveTextContent('₹450 / 4 = ₹112.50 each');
    expect(screen.getByTestId('share-preview')).not.toHaveAttribute('aria-live');

    fireEvent.change(screen.getByLabelText('What was it for?'), { target: { value: 'Blinkit' } });
    fireEvent.click(screen.getByRole('button', { name: /^save ₹450/i }));

    const expenses = getState().expenses;
    expect(expenses).toHaveLength(1);
    expect(expenses[0]).toMatchObject({ amountPaise: 45000, paidBy: flat.me, categoryId: 'groceries', note: 'Blinkit' });
    expect(expenses[0]!.shares.map((s) => s.paise)).toEqual([11250, 11250, 11250, 11250]);
    expect(onDone).toHaveBeenCalled();
    expect(screen.getByText('Added ₹450 for Blinkit.')).toBeInTheDocument();
  });

  it('says "Fix the split" when an amount is typed but exact shares do not add up', () => {
    seedFlat();
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    press('100');
    fireEvent.click(screen.getByRole('button', { name: 'Exact amounts' }));
    fireEvent.change(screen.getByLabelText('Riya amount in rupees'), { target: { value: '30' } });
    const button = screen.getByRole('button', { name: /fix the split/i });
    expect(button).toBeDisabled();
    expect(screen.getByTestId('share-preview')).toHaveTextContent(/too much|left to assign/i);
  });

  it('handles remainder paise so shares always sum', () => {
    seedFlat();
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    fireEvent.click(within(screen.getByRole('group', { name: 'Split with' })).getByRole('button', { name: 'Riya' }));
    press('100');
    expect(screen.getByTestId('share-preview')).toHaveTextContent('₹100 / 3 = ₹33.33 each, remainder paise handled');
    fireEvent.click(screen.getByRole('button', { name: /^save/i }));
    const shares = getState().expenses[0]!.shares;
    expect(shares.reduce((sum, s) => sum + s.paise, 0)).toBe(10000);
    expect(shares).toHaveLength(3);
  });

  it('Undo removes the saved expense', () => {
    seedFlat();
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    press('90');
    fireEvent.click(screen.getByRole('button', { name: /^save/i }));
    expect(getState().expenses).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(getState().expenses).toHaveLength(0);
    expect(screen.getByText('Undone.')).toBeInTheDocument();
  });

  it('keeps the draft in sessionStorage', () => {
    seedFlat();
    const first = renderInLedger(<ExpenseComposer onDone={() => {}} />);
    press('725');
    first.unmount();
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    expect(screen.getByTestId('amount')).toHaveTextContent('725');
  });
});

describe('Home balance copy', () => {
  it('says you get money when others owe you', () => {
    seedFlat((s, f) => spend(s, f, 400, f.me));
    renderInLedger(<HomeScreen />);
    expect(screen.getByText('You get')).toBeInTheDocument();
    expect(screen.getByTestId('net-amount')).toHaveTextContent('₹300');
    expect(screen.getAllByText('owes you ₹100', { selector: 'p' })).toHaveLength(3);
  });

  it('says you owe money when you are behind', () => {
    seedFlat((s, f) => spend(s, f, 800, f.riya));
    renderInLedger(<HomeScreen />);
    expect(screen.getByText('You owe')).toBeInTheDocument();
    expect(screen.getByText('you owe ₹200', { selector: 'p' })).toBeInTheDocument();
  });

  it('says all settled with no balances', () => {
    seedFlat();
    renderInLedger(<HomeScreen />);
    expect(screen.getByText('All settled')).toBeInTheDocument();
    expect(screen.getByText(/add your first expense/i)).toBeInTheDocument();
  });
});

describe('Home with a removed person', () => {
  const remove = (id: string) => (s: ReturnType<typeof getState>) => ({
    ...s,
    members: s.members.map((m) => (m.id === id ? { ...m, deletedAt: '2025-06-10T00:00:00.000Z' } : m)),
  });

  it('keeps listing a removed person who still has a balance, so it can be settled', () => {
    seedFlat((s, f) => remove(f.riya)(spend(s, f, 400, f.me)));
    renderInLedger(<HomeScreen />);
    expect(screen.getByText('Riya (removed)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Settle with Riya (removed)' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /mark as settled/i }));
    expect(getState().settlements).toHaveLength(1);
    expect(screen.queryByText('Riya (removed)')).not.toBeInTheDocument();
  });

  it('hides a removed person who is settled up', () => {
    seedFlat((s, f) => remove(f.riya)(s));
    renderInLedger(<HomeScreen />);
    expect(screen.queryByText(/Riya/)).not.toBeInTheDocument();
  });
});

describe('Settle flow', () => {
  it('records a settlement and Undo takes it back', () => {
    const flat = seedFlat((s, f) => spend(s, f, 400, f.me));
    renderInLedger(<HomeScreen />);
    expect(screen.getByText('You get')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Settle with Riya' }));
    const dialog = screen.getByRole('dialog', { name: /settle with riya/i });
    expect(within(dialog).getByLabelText('Amount in rupees')).toHaveValue('100');
    fireEvent.click(within(dialog).getByRole('button', { name: /mark as settled/i }));

    const settlements = getState().settlements;
    expect(settlements).toHaveLength(1);
    expect(settlements[0]).toMatchObject({ from: flat.riya, to: flat.me, paise: 10000 });
    expect(screen.getByText('Marked ₹100 as settled with Riya.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(getState().settlements).toHaveLength(0);
  });

  it('offers a UPI deep link with the amount when you owe someone with a UPI id', () => {
    seedFlat((s, f) => spend(s, f, 800, f.arjun));
    renderInLedger(<HomeScreen />);
    const link = screen.getByRole('link', { name: 'Settle with Arjun' });
    expect(link.getAttribute('href')).toBe(
      'upi://pay?pa=arjun@oksbi&pn=Arjun&am=200.00&cu=INR&tn=Baant%20Flat%204B',
    );
  });
});

describe('Activity delete and restore', () => {
  it('deletes with Undo, then lists it under Recently deleted', () => {
    seedFlat((s, f) => spend(s, f, 400, f.me, 'Milk run'));
    renderInLedger(<ActivityScreen />);
    fireEvent.click(screen.getByRole('button', { name: /^milk run/i }));
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    expect(getState().expenses[0]!.deletedAt).toBeDefined();
    expect(screen.getByText('Recently deleted')).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    });
    expect(getState().expenses[0]!.deletedAt).toBeUndefined();
  });

  it('filters by search text', () => {
    seedFlat((s, f) => spend(spend(s, f, 400, f.me, 'Milk run'), f, 200, f.riya, 'Chai'));
    renderInLedger(<ActivityScreen />);
    fireEvent.change(screen.getByLabelText('Search notes'), { target: { value: 'chai' } });
    expect(screen.getByRole('button', { name: /^chai/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^milk run/i })).not.toBeInTheDocument();
  });
});

describe('Settle everything plan', () => {
  it('shows the fewest payments and marks one paid with Undo', () => {
    // Riya and Arjun each paid 800, split four ways: Aman and Meera owe, Riya and Arjun are owed.
    const flat = seedFlat((s, f) => spend(spend(s, f, 800, f.riya), f, 800, f.arjun));
    renderInLedger(<HomeScreen />);
    expect(screen.getByRole('heading', { name: 'Settle everything in 2 payments' })).toBeInTheDocument();
    const button = screen.getAllByRole('button', { name: /as paid$/ })[0]!;
    fireEvent.click(button);
    expect(getState().settlements).toHaveLength(1);
    expect(getState().settlements[0]!.from).not.toBe(flat.riya);
    fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(getState().settlements).toHaveLength(0);
  });

  it('stays hidden when nothing is owed', () => {
    seedFlat();
    renderInLedger(<HomeScreen />);
    expect(screen.queryByText(/settle everything/i)).not.toBeInTheDocument();
  });
});

describe('Payments history', () => {
  it('filters to payments only and a person, and delete has Undo', () => {
    const flat = seedFlat((s, f) => {
      const withSpend = spend(s, f, 400, f.me, 'Veggies');
      return addSettlement(withSpend, {
        householdId: f.householdId,
        from: f.riya,
        to: f.me,
        paise: 10000,
        date: TODAY,
        method: 'upi',
      }).state;
    });
    renderInLedger(<ActivityScreen />);
    expect(screen.getByText('Veggies')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Payments' }));
    expect(screen.queryByText('Veggies')).not.toBeInTheDocument();
    expect(screen.getByText(/Riya paid/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by person'), { target: { value: flat.arjun } });
    expect(screen.getByText('Nothing matches that.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by person'), { target: { value: flat.riya } });
    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    expect(getState().settlements[0]!.deletedAt).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(getState().settlements[0]!.deletedAt).toBeUndefined();
  });
});

describe('Person summary', () => {
  it('shows the balance, category mix and running list for one person', () => {
    const flat = seedFlat((s, f) => spend(s, f, 400, f.me, 'Veggies'));
    renderInLedger(<PersonScreen memberId={flat.riya} />);
    expect(screen.getByTestId('pair-balance')).toHaveTextContent('Riya owes you ₹100');
    expect(screen.getByText('Between you and Riya')).toBeInTheDocument();
    expect(screen.getByText('Veggies')).toBeInTheDocument();
    expect(screen.getByText('Groceries')).toBeInTheDocument();
  });

  it('is reachable from the Home row', () => {
    const flat = seedFlat((s, f) => spend(s, f, 400, f.me));
    renderInLedger(<HomeScreen />);
    expect(screen.getByRole('link', { name: /^Riya.*owes you/ })).toHaveAttribute('href', `/people/${flat.riya}`);
  });

  it('says so for an unknown person', () => {
    seedFlat();
    renderInLedger(<PersonScreen memberId="nobody" />);
    expect(screen.getByText('Could not find that person')).toBeInTheDocument();
  });
});

describe('Sync conflict note', () => {
  it('lists edits that were replaced and lets you dismiss them', () => {
    seedFlat((s, f) => spend(s, f, 400, f.me, 'Veggies'));
    addConflicts([{ id: 'c1', kind: 'expense', label: 'Veggies, ₹400', deleted: false, at: 'now' }]);
    renderInLedger(<ActivityScreen />);
    expect(screen.getByText('A flatmate changed the expense Veggies, ₹400. Your edit was replaced.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /dismiss note about veggies/i }));
    expect(screen.queryByText(/Your edit was replaced/)).not.toBeInTheDocument();
    clearConflicts();
  });
});

describe('Hinglish labels', () => {
  it('switches Home copy with the language pref and back', () => {
    seedFlat((s, f) => spend(s, f, 400, f.me));
    setPrefs({ nudgeLanguage: 'hinglish' });
    renderInLedger(<HomeScreen />);
    expect(screen.getByText('Tumhe milenge')).toBeInTheDocument();
    expect(screen.getByText('Kaun kisko dega')).toBeInTheDocument();
    expect(screen.getAllByText('tumhe dega ₹100', { selector: 'p' })).toHaveLength(3);
    act(() => setPrefs({ nudgeLanguage: 'english' }));
    expect(screen.getByText('You get')).toBeInTheDocument();
  });
});
