import {
  canBeGeneratedAgain,
  commentAfter,
  STACK_FAILURES,
} from '@change-review/domain/value-objects/stack-progress.vo';
import { describe, expect, it } from 'vitest';

describe('commentAfter', () => {
  it.each([
    ['generating', null, 'keep'],
    ['ready', null, 'layers'],
    ['failed', 'not-generated', 'failed'],
    ['failed', 'broke-rules', 'failed'],
    ['failed', 'no-draft-in-time', 'failed'],
    ['failed', 'insufficient-credits', 'failed'],
    ['failed', 'too-large', 'too-large'],
  ] as const)(
    'for a stack that is %s because of %s, says %s',
    (state, failure, comment) => {
      expect(commentAfter({ state, failure })).toBe(comment);
    },
  );
});

describe('canBeGeneratedAgain', () => {
  it('is so after every failure but a change that is too large', () => {
    expect(
      STACK_FAILURES.filter((failure) =>
        canBeGeneratedAgain({ state: 'failed', failure, trial: false }),
      ),
    ).toEqual([
      'not-generated',
      'broke-rules',
      'insufficient-credits',
      'no-draft-in-time',
    ]);
  });

  it('is never so while a stack generates, once it is ready, or for a trial', () => {
    expect(
      canBeGeneratedAgain({ state: 'generating', failure: null, trial: false }),
    ).toBe(false);
    expect(
      canBeGeneratedAgain({ state: 'ready', failure: null, trial: false }),
    ).toBe(false);
    expect(
      canBeGeneratedAgain({
        state: 'failed',
        failure: 'not-generated',
        trial: true,
      }),
    ).toBe(false);
  });
});
