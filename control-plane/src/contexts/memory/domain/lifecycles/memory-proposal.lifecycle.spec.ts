import { MEMORY_PROPOSAL_LIFECYCLE } from '@memory/domain/lifecycles/memory-proposal.lifecycle';
import { describe, expect, it } from 'vitest';

describe('MEMORY_PROPOSAL_LIFECYCLE', () => {
  it('ends only once merged or closed', () => {
    expect(MEMORY_PROPOSAL_LIFECYCLE.terminal).toEqual(['merged', 'closed']);
  });

  it('waits for a person to accept or close a proposal before anything opens it', () => {
    expect(MEMORY_PROPOSAL_LIFECYCLE.eventsFrom('proposed')).toEqual([
      'accept',
      'close',
    ]);
  });

  it('opens, forgets or closes an accepted proposal, and withdraws an opened one back to accepted', () => {
    expect(MEMORY_PROPOSAL_LIFECYCLE.eventsFrom('accepted')).toEqual([
      'open',
      'forget',
      'close',
    ]);
    expect(MEMORY_PROPOSAL_LIFECYCLE.transitions.withdraw.to).toBe('accepted');
  });
});
