export type PersonShare = { personId: string; paise: number };
export type WeightedPerson = { personId: string; weight: number };
export type Transfer = { from: string; to: string; paise: number };
export type SplitExpense = { paidBy: string; shares: PersonShare[] };

/** Splits a total equally. Leftover paise go one each to the first people in order. */
export function splitEvenly(totalPaise: number, personIds: string[]): PersonShare[] {
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0 || personIds.length === 0) {
    throw new Error('Add people and enter a valid amount.');
  }
  const base = Math.floor(totalPaise / personIds.length);
  const remainder = totalPaise % personIds.length;
  return personIds.map((personId, index) => ({
    personId,
    paise: base + (index < remainder ? 1 : 0),
  }));
}

/** Weighted split using the largest-remainder method so shares always sum to the total. */
export function splitByShares(totalPaise: number, shares: WeightedPerson[]): PersonShare[] {
  const invalid =
    !Number.isSafeInteger(totalPaise) ||
    totalPaise < 0 ||
    shares.length === 0 ||
    shares.some((s) => !Number.isFinite(s.weight) || s.weight <= 0);
  if (invalid) {
    throw new Error('Shares must be positive.');
  }

  const totalWeight = shares.reduce((sum, s) => sum + s.weight, 0);
  const raw = shares.map((s) => (totalPaise * s.weight) / totalWeight);
  const result = shares.map((s, i) => ({
    personId: s.personId,
    paise: Math.floor(raw[i] ?? 0),
  }));

  const byRemainder = raw
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder);

  const allocated = result.reduce((sum, r) => sum + r.paise, 0);
  let leftover = totalPaise - allocated;
  for (let i = 0; leftover > 0; leftover--, i++) {
    const target = result[byRemainder[i]?.index ?? 0];
    if (target) {
      target.paise++;
    }
  }
  return result;
}

/**
 * Net position per person. Positive = is owed money, negative = owes money.
 * Settlements move `from` toward zero (they paid) and `to` toward zero (they received).
 */
export function groupNets(
  ids: string[],
  expenses: SplitExpense[],
  settlements: Transfer[] = [],
): Record<string, number> {
  const nets: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));

  for (const expense of expenses) {
    const total = expense.shares.reduce((sum, s) => sum + s.paise, 0);
    nets[expense.paidBy] = (nets[expense.paidBy] ?? 0) + total;
    for (const share of expense.shares) {
      nets[share.personId] = (nets[share.personId] ?? 0) - share.paise;
    }
  }

  for (const settlement of settlements) {
    nets[settlement.from] = (nets[settlement.from] ?? 0) + settlement.paise;
    nets[settlement.to] = (nets[settlement.to] ?? 0) - settlement.paise;
  }
  return nets;
}

/** Greedy pairing of debtors and creditors in listed order. */
export function simplifyTransfers(nets: Record<string, number>): Transfer[] {
  const entries = Object.entries(nets);
  const debtors = entries.filter(([, v]) => v < 0).map(([id, v]) => ({ id, paise: -v }));
  const creditors = entries.filter(([, v]) => v > 0).map(([id, v]) => ({ id, paise: v }));
  const transfers: Transfer[] = [];

  let d = 0;
  let c = 0;
  while (d < debtors.length && c < creditors.length) {
    const debtor = debtors[d]!;
    const creditor = creditors[c]!;
    const paise = Math.min(debtor.paise, creditor.paise);
    transfers.push({ from: debtor.id, to: creditor.id, paise });
    debtor.paise -= paise;
    creditor.paise -= paise;
    if (debtor.paise === 0) d++;
    if (creditor.paise === 0) c++;
  }
  return transfers;
}
