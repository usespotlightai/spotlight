import { PUSH_DIFF_LIFECYCLE } from '@change-review/domain/lifecycles/push-diff.lifecycle';
import { describe, expect, it } from 'vitest';

describe('PUSH_DIFF_LIFECYCLE', () => {
  it('settles a push diff once, from waiting', () => {
    expect(PUSH_DIFF_LIFECYCLE.terminal).toEqual([
      'diffed',
      'failed',
      'superseded',
    ]);
  });
});
