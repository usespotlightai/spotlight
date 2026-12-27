import { commentAfter } from '@change-review/domain/value-objects/stack-progress.vo';
import { describe, expect, it } from 'vitest';

describe('commentAfter', () => {
  it.each([
    ['generating', 'keep'],
    ['ready', 'write'],
    ['failed', 'remove'],
  ] as const)(
    'for a stack that is %s, says to %s the comment',
    (state, comment) => {
      expect(commentAfter(state)).toBe(comment);
    },
  );
});
