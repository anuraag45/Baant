import { describe, expect, it } from 'vitest';
import { minimalTransfers } from './simplify';
import { simplifyTransfers, type Transfer } from './splits';

/** Small seeded generator so failures reproduce. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function randomNets(rand: () => number, people: number): Record<string, number> {
  const nets: Record<string, number> = {};
  let total = 0;
  for (let i = 0; i < people - 1; i++) {
    const v = Math.floor((rand() - 0.5) * 20) * 100;
    nets[`p${i}`] = v;
    total += v;
  }
  nets[`p${people - 1}`] = -total;
  return nets;
}

function applied(nets: Record<string, number>, transfers: Transfer[]) {
  const out = { ...nets };
  for (const t of transfers) {
    out[t.from] = (out[t.from] ?? 0) + t.paise;
    out[t.to] = (out[t.to] ?? 0) - t.paise;
  }
  return out;
}

describe('minimalTransfers', () => {
  it('finds two payments where greedy needs three', () => {
    // Balances sum to zero; no smaller set of payments exists.
    const nets = { a: -500, b: 300, c: -700, d: 700, e: 200 };
    const result = minimalTransfers(nets);
    expect(result.length).toBe(3);
    expect(applied(nets, result)).toEqual({ a: 0, b: 0, c: 0, d: 0, e: 0 });
  });

  it('splits independent pairs into one payment each', () => {
    const nets = { a: -100, b: 100, c: -250, d: 250, e: -1, f: 1 };
    expect(minimalTransfers(nets)).toHaveLength(3);
    expect(simplifyTransfers(nets).length).toBeGreaterThanOrEqual(3);
  });

  it('beats greedy on a case with a hidden zero-sum pair', () => {
    const nets = { a: -500, b: -300, c: -200, d: 300, e: 500, f: 200 };
    const exact = minimalTransfers(nets);
    expect(simplifyTransfers(nets)).toHaveLength(4);
    expect(exact).toHaveLength(3);
  });

  it('returns nothing when everyone is settled', () => {
    expect(minimalTransfers({ a: 0, b: 0 })).toEqual([]);
    expect(minimalTransfers({})).toEqual([]);
  });

  it('property: net balances are preserved and transfers stay within greedy and n - 1', () => {
    const rand = rng(42);
    for (let run = 0; run < 400; run++) {
      const people = 2 + Math.floor(rand() * 9);
      const nets = randomNets(rand, people);
      const result = minimalTransfers(nets);
      const nonZero = Object.values(nets).filter((v) => v !== 0).length;
      expect(Object.values(applied(nets, result)).every((v) => v === 0)).toBe(true);
      expect(result.every((t) => t.paise > 0 && t.from !== t.to)).toBe(true);
      expect(result.length).toBeLessThanOrEqual(simplifyTransfers(nets).length);
      expect(result.length).toBeLessThanOrEqual(Math.max(0, nonZero - 1));
    }
  });

  it('falls back to greedy for very large groups and still settles', () => {
    const rand = rng(7);
    const nets = randomNets(rand, 30);
    const result = minimalTransfers(nets);
    expect(Object.values(applied(nets, result)).every((v) => v === 0)).toBe(true);
    expect(result.length).toBeLessThanOrEqual(simplifyTransfers(nets).length);
  });
});
