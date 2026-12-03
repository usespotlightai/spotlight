import { describe, expect, it, vi } from 'vitest';

import { ProposalWaits } from '@/hooks/useProposalWaits';

describe('ProposalWaits', () => {
  it('keeps a wait per proposal, and tells listeners only when it changes', () => {
    const waits = new ProposalWaits();
    const listener = vi.fn();
    waits.subscribe(listener);

    expect(waits.dispatch(3, { type: 'sent' })).toBeNull();
    expect(waits.waitOf(3)).toBe('sending');
    expect(waits.waitOf(4)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    waits.dispatch(3, { type: 'observed', state: 'open' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('forgets the wait and gives the outcome once the task is created', () => {
    const waits = new ProposalWaits();
    waits.dispatch(3, { type: 'sent' });
    waits.dispatch(3, { type: 'accepted' });

    expect(waits.dispatch(3, { type: 'observed', state: 'created' })).toBe(
      'created',
    );
    expect(waits.waitOf(3)).toBeNull();
  });

  it('stops telling a listener once it unsubscribed', () => {
    const waits = new ProposalWaits();
    const listener = vi.fn();
    const unsubscribe = waits.subscribe(listener);

    unsubscribe();
    waits.dispatch(3, { type: 'sent' });

    expect(listener).not.toHaveBeenCalled();
  });
});
