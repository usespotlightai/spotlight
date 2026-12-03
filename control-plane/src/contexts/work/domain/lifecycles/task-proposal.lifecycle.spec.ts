import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { TASK_PROPOSAL_LIFECYCLE } from '@work/domain/lifecycles/task-proposal.lifecycle';
import { describe, expect, it } from 'vitest';

describe('TASK_PROPOSAL_LIFECYCLE', () => {
  it('ends only once a proposal became a task', () => {
    expect(TASK_PROPOSAL_LIFECYCLE.terminal).toEqual(['created']);
  });

  it('brings back a dismissed or replaced proposal, but not an accepted one', () => {
    expect(TASK_PROPOSAL_LIFECYCLE.eventsFrom('dismissed')).toEqual([
      'restore',
    ]);
    expect(TASK_PROPOSAL_LIFECYCLE.eventsFrom('replaced')).toEqual(['restore']);
    expect(TASK_PROPOSAL_LIFECYCLE.eventsFrom('accepted')).toEqual([
      'create',
      'reopen',
    ]);
  });

  it('says what the proposal is and what it cannot become', () => {
    expect(() => TASK_PROPOSAL_LIFECYCLE.next('restore', 'open')).toThrow(
      new InvalidTaskProposalError('Proposal is open. It cannot be restored.'),
    );
  });
});
