import { daysBetween } from './dates';

export type LoanPayment = { date: string; amountPaise: number };

export type Loan = {
  id: string;
  personId: string;
  direction: 'lent' | 'borrowed';
  principalPaise: number;
  outstandingPrincipalPaise: number;
  /** Monthly interest in basis points (200 = 2% a month), simple interest on a 30-day month. */
  monthlyRateBps: number;
  interestFree?: boolean;
  accountId?: string;
  startDate: string;
  payments: LoanPayment[];
};

function accruedInterest(principal: number, rateBps: number, days: number): number {
  return Math.floor((principal * rateBps * days) / (10_000 * 30));
}

function paymentsUpTo(loan: Loan, asOf: string): LoanPayment[] {
  return loan.payments.filter((p) => p.date <= asOf).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Walks payments in date order. Each payment clears accrued interest first,
 * then reduces principal. Returns what is left at `asOf`.
 */
function settleLoan(loan: Loan, asOf: string): { principal: number; interest: number } {
  let principal = loan.principalPaise;
  let interest = 0;
  let cursor = loan.startDate;

  for (const payment of paymentsUpTo(loan, asOf)) {
    const days = Math.max(0, daysBetween(cursor, payment.date));
    interest += accruedInterest(principal, loan.monthlyRateBps, days);
    let amount = payment.amountPaise;
    const paidInterest = Math.min(interest, amount);
    interest -= paidInterest;
    amount -= paidInterest;
    principal = Math.max(0, principal - amount);
    cursor = payment.date;
  }

  const tailDays = Math.max(0, daysBetween(cursor, asOf));
  interest += accruedInterest(principal, loan.monthlyRateBps, tailDays);
  return { principal, interest };
}

/** Total still due (principal plus interest) on `asOf`. Interest-free IOUs just subtract payments. */
export function loanDuePaise(loan: Loan, asOf: string): number {
  if (loan.interestFree) {
    const paid = loan.payments
      .filter((p) => p.date <= asOf)
      .reduce((sum, p) => sum + p.amountPaise, 0);
    return Math.max(0, loan.principalPaise - paid);
  }
  const { principal, interest } = settleLoan(loan, asOf);
  return principal + interest;
}

/** Interest still unpaid on `asOf`. */
export function loanInterestPaise(loan: Loan, asOf: string): number {
  return settleLoan(loan, asOf).interest;
}
