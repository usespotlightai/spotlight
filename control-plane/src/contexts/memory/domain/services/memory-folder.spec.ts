import { keysRead, laysOutFolder } from '@memory/domain/services/memory-folder';
import { describe, expect, it } from 'vitest';

describe('a run’s memory folder', () => {
  it('is laid out once any memory applies, was briefed, or stands elsewhere', () => {
    expect(laysOutFolder({ applying: 0, briefed: 0, elsewhere: 0 })).toBe(
      false,
    );
    expect(laysOutFolder({ applying: 1, briefed: 0, elsewhere: 0 })).toBe(true);
    expect(laysOutFolder({ applying: 0, briefed: 1, elsewhere: 0 })).toBe(true);
    expect(laysOutFolder({ applying: 0, briefed: 0, elsewhere: 1 })).toBe(true);
  });

  it('reads the keys of the memory files a run referenced, once each, wherever the folder sits', () => {
    expect(
      keysRead([
        '/workspace/.spotlight/memory/queues.md',
        'cat .spotlight/memory/delivery/build/tests.md',
        '.spotlight/memory/queues.md',
        '.spotlight/memory/delivery/retries.md:12',
      ]).map((each) => each.value),
    ).toEqual(['queues', 'delivery/build/tests', 'delivery/retries']);
  });

  it('reads nothing from a path outside the folder, a file that is not markdown, or a name that is not a key', () => {
    expect(
      keysRead([
        'docs/queues.md',
        '.spotlight/memory/queues.txt',
        '.spotlight/memory/Not A Key.md',
        '.spotlight/memory/a/b/c/d.md',
      ]),
    ).toEqual([]);
  });
});
