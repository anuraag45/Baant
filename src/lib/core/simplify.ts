import { simplifyTransfers, type Transfer } from './splits';

/** Above this many people with a balance, the exact search is skipped (2^n work). */
export const EXACT_LIMIT = 16;

type Net = { id: string; paise: number };

/** Largest debtor pays largest creditor. A group of k people needs at most k - 1 payments. */
function settleGroup(group: Net[]): Transfer[] {
  const debtors = group.filter((p) => p.paise < 0).map((p) => ({ id: p.id, paise: -p.paise }));
  const creditors = group.filter((p) => p.paise > 0).map((p) => ({ ...p }));
  const transfers: Transfer[] = [];
  const bySize = (a: Net, b: Net) => b.paise - a.paise || a.id.localeCompare(b.id);
  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort(bySize);
    creditors.sort(bySize);
    const d = debtors[0]!;
    const c = creditors[0]!;
    const paise = Math.min(d.paise, c.paise);
    transfers.push({ from: d.id, to: c.id, paise });
    d.paise -= paise;
    c.paise -= paise;
    if (d.paise === 0) debtors.shift();
    if (c.paise === 0) creditors.shift();
  }
  return transfers;
}

/**
 * Fewest payments that settle everyone. People are split into the most groups whose balances
 * add up to zero on their own, and each group is settled inside itself (k people, k - 1 payments).
 * The result never has more payments than the greedy `simplifyTransfers`, and every person's
 * net balance after the payments is zero.
 */
export function minimalTransfers(nets: Record<string, number>): Transfer[] {
  const people: Net[] = Object.entries(nets)
    .filter(([, paise]) => paise !== 0)
    .map(([id, paise]) => ({ id, paise }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const greedy = simplifyTransfers(nets);
  const total = people.reduce((sum, p) => sum + p.paise, 0);
  if (people.length === 0 || total !== 0 || people.length > EXACT_LIMIT) {
    return greedy;
  }

  const n = people.length;
  const size = 1 << n;
  const sum = new Array<number>(size).fill(0);
  const best = new Uint8Array(size);
  const pick = new Int8Array(size).fill(-1);
  for (let mask = 1; mask < size; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    sum[mask] = sum[mask & (mask - 1)]! + people[low]!.paise;
    const bonus = sum[mask] === 0 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        const score = best[mask ^ (1 << i)]! + bonus;
        if (pick[mask] === -1 || score > best[mask]!) {
          best[mask] = score;
          pick[mask] = i;
        }
      }
    }
  }

  // Walk the chosen order and cut a group each time the running total returns to zero.
  const order: Net[] = [];
  for (let mask = size - 1; mask > 0; mask ^= 1 << pick[mask]!) {
    order.push(people[pick[mask]!]!);
  }
  order.reverse();
  const transfers: Transfer[] = [];
  let group: Net[] = [];
  let running = 0;
  for (const person of order) {
    group.push(person);
    running += person.paise;
    if (running === 0) {
      transfers.push(...settleGroup(group));
      group = [];
    }
  }
  return transfers.length <= greedy.length ? transfers : greedy;
}
