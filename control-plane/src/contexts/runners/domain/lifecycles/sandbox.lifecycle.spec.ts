import { SANDBOX_LIFECYCLE } from '@runners/domain/lifecycles/sandbox.lifecycle';
import { describe, expect, it } from 'vitest';

describe('SANDBOX_LIFECYCLE', () => {
  it('ends only when the sandbox is gone', () => {
    expect(SANDBOX_LIFECYCLE.terminal).toEqual(['gone']);
  });

  it('takes nothing but its loss while it drains', () => {
    expect(SANDBOX_LIFECYCLE.eventsFrom('draining')).toEqual(['lose']);
  });
});
