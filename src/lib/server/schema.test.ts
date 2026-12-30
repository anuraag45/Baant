import { describe, expect, it } from 'vitest';
import { recordsSchema } from './schema';
import { at, expense } from './testkit';

describe('recordsSchema importKey', () => {
  it('keeps a valid importKey and rejects a malformed one', () => {
    const ok = recordsSchema.safeParse({ expenses: [expense('e1', 1000, at(1), { source: 'import', importKey: 'imp:2025-06-01:1000:abc:1' })] });
    expect(ok.success && ok.data.expenses[0]?.importKey).toBe('imp:2025-06-01:1000:abc:1');
    const bad = recordsSchema.safeParse({ expenses: [expense('e1', 1000, at(1), { importKey: 'has spaces and / slash' })] });
    expect(bad.success).toBe(false);
  });
});
