// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseComposer } from '@/components/ExpenseComposer';
import { getState } from '@/lib/ledger/store';
import { renderInLedger, resetStore, seedFlat } from '@/test/helpers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

const fetchMock = vi.fn();

beforeEach(() => {
  resetStore();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

const draft = {
  amountPaise: 125000,
  note: 'Blinkit groceries',
  date: null,
  payer: null,
  splitWith: ['Riya', 'Arjun'],
  categoryId: 'groceries',
  confidence: 0.85,
};

function openAndRead(text: string) {
  fireEvent.click(screen.getByRole('button', { name: /paste or scan/i }));
  fireEvent.change(screen.getByLabelText(/paste a message/i), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
}

describe('Paste or scan', () => {
  it('shows an editable draft and adds it in one tap as an AI-sourced expense', async () => {
    const flat = seedFlat();
    const onDone = vi.fn();
    fetchMock.mockResolvedValue(reply({ ok: true, data: { drafts: [draft], source: 'local' } }));
    renderInLedger(<ExpenseComposer onDone={onDone} />);
    openAndRead('Paid 1,250 for Blinkit groceries, split with Riya and Arjun');

    expect(await screen.findByText('₹1,250')).toBeInTheDocument();
    expect(screen.getByText('You paid, split 3 ways, Today')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add ₹1,250' }));

    const [expense] = getState().expenses;
    expect(expense).toMatchObject({ amountPaise: 125000, paidBy: flat.me, source: 'ai', categoryId: 'groceries' });
    expect(expense!.shares.map((s) => s.memberId).sort()).toEqual([flat.me, flat.riya, flat.arjun].sort());
    expect(onDone).toHaveBeenCalled();
  });

  it('Edit fills the keypad form instead of saving', async () => {
    seedFlat();
    fetchMock.mockResolvedValue(reply({ ok: true, data: { drafts: [draft], source: 'local' } }));
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    openAndRead('Paid 1,250 for Blinkit groceries');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    await waitFor(() => expect(screen.getByTestId('amount')).toHaveTextContent('1,250'));
    expect(screen.getByLabelText('What was it for?')).toHaveValue('Blinkit groceries');
    expect(getState().expenses).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^save ₹1,250/i }));
    expect(getState().expenses[0]).toMatchObject({ amountPaise: 125000, source: 'ai' });
  });

  it('shows the friendly fallback when nothing could be read', async () => {
    seedFlat();
    fetchMock.mockResolvedValue(reply({ ok: false, reason: 'no_key' }));
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    openAndRead('we should talk about the flat soon please');
    expect(await screen.findByText(/couldn.t read that, enter manually/i)).toBeInTheDocument();
    expect(getState().expenses).toHaveLength(0);
  });

  it('explains when smart reading is resting but still offers on-device drafts', async () => {
    seedFlat();
    fetchMock.mockResolvedValue(reply({ ok: true, data: { drafts: [draft], source: 'local', aiSkipped: 'quota' } }));
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    openAndRead('Blinkit 1250 stuff for the flat');
    expect(await screen.findByText(/smart reading is resting, so i used on-device reading/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add ₹1,250' })).toBeEnabled();
  });

  it('sends nothing until a button is pressed', () => {
    seedFlat();
    renderInLedger(<ExpenseComposer onDone={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /paste or scan/i }));
    fireEvent.change(screen.getByLabelText(/paste a message/i), { target: { value: 'Rs 450 chai' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Read it' })).toBeEnabled();
  });
});
