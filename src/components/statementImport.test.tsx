// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StatementImport } from '@/components/StatementImport';
import { HDFC_CSV, BAD_BALANCE_CSV, UPI_APP_CSV } from '@/lib/core/statementFixtures';
import { getState } from '@/lib/ledger/store';
import { renderInLedger, resetStore, seedFlat } from '@/test/helpers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/import',
}));

beforeEach(() => {
  resetStore();
});

function paste(csv: string) {
  fireEvent.change(screen.getByLabelText(/paste your statement/i), { target: { value: csv } });
  fireEvent.click(screen.getByRole('button', { name: 'Read statement' }));
}

const live = () => screen.getByText(/selected,/);

describe('Statement import', () => {
  it('previews a pasted statement with shared-looking rows on and personal rows off', () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    paste(HDFC_CSV);
    expect(screen.getByText('Found 4 payments')).toBeInTheDocument();
    expect(live()).toHaveTextContent('3 selected, ₹2,334.50');
    const rahul = screen.getByText('Rahul Sharma').closest('li')!;
    expect(within(rahul).getByRole('button', { name: 'Mine only' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Add 3 expenses' })).toBeEnabled();
  });

  it('updates the live total as rows are toggled and bulk selected', () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    paste(HDFC_CSV);
    const swiggy = screen.getByText('Swiggy').closest('li')!;
    fireEvent.click(within(swiggy).getByRole('button', { name: 'Mine only' }));
    expect(live()).toHaveTextContent('2 selected, ₹1,884.50');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(live()).toHaveTextContent('0 selected, ₹0');
    expect(screen.getByRole('button', { name: 'Add 0 expenses' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Select all shared-looking' }));
    expect(live()).toHaveTextContent('3 selected, ₹2,334.50');
  });

  it('adds only selected rows, honouring edits, as import expenses', () => {
    const flat = seedFlat();
    renderInLedger(<StatementImport />);
    paste(HDFC_CSV);
    const swiggy = screen.getByText('Swiggy').closest('li')!;
    fireEvent.click(within(swiggy).getByRole('button', { name: /edit details for swiggy/i }));
    fireEvent.change(within(swiggy).getByLabelText('Amount (₹)'), { target: { value: '400' } });
    const split = within(swiggy).getByRole('group', { name: 'Split with for Swiggy' });
    fireEvent.click(within(split).getByRole('button', { name: 'Riya' }));
    fireEvent.click(within(split).getByRole('button', { name: 'You' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 expenses' }));

    const expenses = getState().expenses;
    expect(expenses).toHaveLength(3);
    expect(expenses.every((e) => e.source === 'import' && e.importKey)).toBe(true);
    const sw = expenses.find((e) => e.note === 'Swiggy')!;
    expect(sw.amountPaise).toBe(40_000);
    expect(sw.paidBy).toBe(flat.me);
    expect(sw.shares.map((s) => s.memberId).sort()).toEqual([flat.me, flat.riya].sort());
    expect(screen.getByText('Added 3 expenses')).toBeInTheDocument();
  });

  it('one Undo takes the whole batch back', async () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    paste(HDFC_CSV);
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 expenses' }));
    expect(getState().expenses).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /undo/i })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    await waitFor(() => expect(getState().expenses).toHaveLength(0));
  });

  it('re-importing the same statement adds nothing and says so', () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    paste(HDFC_CSV);
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 expenses' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import another' }));
    paste(HDFC_CSV);
    expect(screen.getByText(/already in your expenses, so nothing new is switched on/)).toBeInTheDocument();
    expect(screen.getAllByText('Already added').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole('button', { name: 'Add 0 expenses' })).toBeDisabled();
    expect(getState().expenses).toHaveLength(3);
  });

  it('shows a friendly error and a manual path when balances do not add up', () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    paste(BAD_BALANCE_CSV);
    expect(screen.getByRole('alert')).toHaveTextContent(/do not add up/);
    expect(screen.getByRole('link', { name: 'Enter expenses manually' })).toHaveAttribute('href', '/add');
    paste('hello world');
    expect(screen.getByRole('alert')).toHaveTextContent(/could not find the columns/);
  });

  it('warns when a UPI export has no balances to check', () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    paste(UPI_APP_CSV);
    expect(screen.getByText(/no balances, so I could not double check/)).toBeInTheDocument();
  });

  it('reads an uploaded .csv file on the phone and rejects oversized files', async () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    const input = screen.getByLabelText('Statement file (.csv)');
    const file = new File([HDFC_CSV], 'hdfc.csv', { type: 'text/csv' });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    expect(await screen.findByText('Found 4 payments')).toBeInTheDocument();
  });

  it('rejects an oversized file with a friendly message', async () => {
    seedFlat();
    renderInLedger(<StatementImport />);
    const big = new File(['x'], 'big.csv', { type: 'text/csv' });
    Object.defineProperty(big, 'size', { value: 5_000_000 });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Statement file (.csv)'), { target: { files: [big] } });
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/too big/);
  });

  it('never sends the statement anywhere', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    seedFlat();
    renderInLedger(<StatementImport />);
    paste(HDFC_CSV);
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 expenses' }));
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
