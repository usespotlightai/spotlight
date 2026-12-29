import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ProposalWaits, useProposalWaits } from '@/hooks/useProposalWaits';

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

describe('useProposalWaits', () => {
  it('starts anew for another task, also where the page stays mounted', () => {
    const { result, rerender } = renderHook(({ of }) => useProposalWaits(of), {
      initialProps: { of: 'task_1' },
    });
    const first = result.current;
    first.setReason(1, 'Too risky');

    rerender({ of: 'task_1' });
    expect(result.current).toBe(first);

    rerender({ of: 'task_2' });
    expect(result.current.reasonOf(1)).toBeNull();

    // A dismissal of the first task that ends late.
    result.current.setReason(1, 'Out of scope');
    first.setReason(1, null);
    expect(result.current.reasonOf(1)).toBe('Out of scope');
  });
});
