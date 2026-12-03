import { DISPATCH_LIFECYCLE } from '@work/domain/lifecycles/dispatch.lifecycle';
import { describe, expect, it } from 'vitest';

describe('DISPATCH_LIFECYCLE', () => {
  it('settles a dispatch once it is enqueued or refused', () => {
    expect(DISPATCH_LIFECYCLE.terminal).toEqual(['enqueued', 'refused']);
  });

  it('never enqueues a refused run, nor refuses an enqueued one', () => {
    expect(DISPATCH_LIFECYCLE.can('enqueue', 'refused')).toBe(false);
    expect(DISPATCH_LIFECYCLE.can('refuse', 'enqueued')).toBe(false);
  });
});
