import { HOOK_FIRING_LIFECYCLE } from '@integrations/domain/lifecycles/hook-firing.lifecycle';
import { describe, expect, it } from 'vitest';

describe('hook firing lifecycle', () => {
  it('finishes done, failed, superseded or skipped, and leaves none of them', () => {
    expect(HOOK_FIRING_LIFECYCLE.terminal).toEqual([
      'done',
      'failed',
      'superseded',
      'skipped',
    ]);
  });

  it('is claimed again while working, once its lease ran out', () => {
    expect(HOOK_FIRING_LIFECYCLE.can('claim', 'working')).toBe(true);
  });

  it('leaves pending only by being claimed', () => {
    expect(HOOK_FIRING_LIFECYCLE.eventsFrom('pending')).toEqual(['claim']);
  });
});
