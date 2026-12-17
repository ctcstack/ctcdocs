import { describe, expect, it } from 'vitest';

import { keep } from './bounded.js';

describe('keep', () => {
  it('lets the oldest entry go past the bound', () => {
    const entries = new Map<string, number>();
    for (const [index, key] of ['a', 'b', 'c'].entries()) {
      keep(entries, key, index, 2);
    }
    expect([...entries.keys()]).toEqual(['b', 'c']);
  });
});
