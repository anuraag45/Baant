import { describe, expect, it } from 'vitest';
import { groupNets, simplifyTransfers, splitByShares, splitEvenly } from './splits';

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

describe('splitEvenly', () => {
  it('allocates the remainder in member order', () => {
    expect(splitEvenly(100, ['a', 'b', 'c']).map((x) => x.paise)).toEqual([34, 33, 33]);
  });

  it('gives a total of 0 to everyone', () => {
    expect(splitEvenly(0, ['a', 'b']).map((x) => x.paise)).toEqual([0, 0]);
  });

  it('gives a single person the whole amount', () => {
    expect(splitEvenly(12345, ['a'])).toEqual([{ personId: 'a', paise: 12345 }]);
  });

  it('splits 100 paise three ways without losing a paise', () => {
    const shares = splitEvenly(100, ['a', 'b', 'c']);
    expect(sum(shares.map((s) => s.paise))).toBe(100);
  });

  it('rejects empty groups and bad totals', () => {
    expect(() => splitEvenly(100, [])).toThrow();
    expect(() => splitEvenly(-1, ['a'])).toThrow();
    expect(() => splitEvenly(1.5, ['a'])).toThrow();
  });
});

describe('splitByShares', () => {
  it('shares sum to the total', () => {
    const result = splitByShares(101, [
      { personId: 'a', weight: 1 },
      { personId: 'b', weight: 2 },
    ]);
    expect(sum(result.map((x) => x.paise))).toBe(101);
  });

  it('gives the extra paise to the largest remainder', () => {
    const result = splitByShares(101, [
      { personId: 'a', weight: 1 },
      { personId: 'b', weight: 2 },
    ]);
    expect(result.map((x) => x.paise)).toEqual([34, 67]);
  });

  it('handles uneven rent shares', () => {
    const result = splitByShares(2500000, [
      { personId: 'a', weight: 3 },
      { personId: 'b', weight: 2 },
      { personId: 'c', weight: 2 },
    ]);
    expect(sum(result.map((x) => x.paise))).toBe(2500000);
  });

  it('rejects non-positive weights', () => {
    expect(() => splitByShares(100, [{ personId: 'a', weight: 0 }])).toThrow('positive');
    expect(() => splitByShares(100, [])).toThrow('positive');
  });
});

describe('groupNets and simplifyTransfers', () => {
  it('nets sum to zero and simplify to zero', () => {
    const nets = groupNets(
      ['a', 'b', 'c'],
      [
        {
          paidBy: 'a',
          shares: [
            { personId: 'a', paise: 10000 },
            { personId: 'b', paise: 5000 },
            { personId: 'c', paise: 5000 },
          ],
        },
      ],
    );
    const after = { ...nets };
    for (const t of simplifyTransfers(nets)) {
      after[t.from] = (after[t.from] ?? 0) + t.paise;
      after[t.to] = (after[t.to] ?? 0) - t.paise;
    }
    expect(sum(Object.values(nets))).toBe(0);
    expect(Object.values(after).every((v) => v === 0)).toBe(true);
  });

  it('applies settlements', () => {
    const expenses = [
      {
        paidBy: 'a',
        shares: [
          { personId: 'a', paise: 500 },
          { personId: 'b', paise: 500 },
        ],
      },
    ];
    const nets = groupNets(['a', 'b'], expenses, [{ from: 'b', to: 'a', paise: 500 }]);
    expect(nets).toEqual({ a: 0, b: 0 });
  });

  it('simplifies a multi-party chain into the fewest greedy transfers', () => {
    // a paid for b, b paid for c: c owes b 300, b owes a 200
    const nets = groupNets(
      ['a', 'b', 'c'],
      [
        {
          paidBy: 'a',
          shares: [{ personId: 'b', paise: 200 }],
        },
        {
          paidBy: 'b',
          shares: [{ personId: 'c', paise: 300 }],
        },
      ],
    );
    expect(nets).toEqual({ a: 200, b: 100, c: -300 });
    expect(simplifyTransfers(nets)).toEqual([
      { from: 'c', to: 'a', paise: 200 },
      { from: 'c', to: 'b', paise: 100 },
    ]);
  });

  it('returns no transfers when everyone is settled', () => {
    expect(simplifyTransfers({ a: 0, b: 0 })).toEqual([]);
  });

  it('counts people not listed in ids', () => {
    const nets = groupNets([], [{ paidBy: 'x', shares: [{ personId: 'y', paise: 5 }] }]);
    expect(nets).toEqual({ x: 5, y: -5 });
  });
});
