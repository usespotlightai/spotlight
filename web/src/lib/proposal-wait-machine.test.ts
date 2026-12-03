import { describe, expect, it } from 'vitest';

import type { Proposal } from '@/lib/chat';
import {
  observedOf,
  type ProposalWait,
  type ProposalWaitEvent,
  type ProposalWaitStep,
  proposalWaitMachine,
} from '@/lib/proposal-wait-machine';

const seen = (state: Proposal['state']): ProposalWaitEvent => ({
  type: 'observed',
  state,
});
const sent: ProposalWaitEvent = { type: 'sent' };
const accepted: ProposalWaitEvent = { type: 'accepted' };
const refused: ProposalWaitEvent = { type: 'refused' };

const step = (
  wait: ProposalWait | null,
  outcome: ProposalWaitStep['outcome'] = null,
): ProposalWaitStep => ({ wait, outcome });

describe('proposalWaitMachine', () => {
  it.each<[ProposalWait | null, ProposalWaitEvent, ProposalWaitStep]>([
    [null, sent, step('sending')],
    ['sending', accepted, step('accepted')],
    ['sending', refused, step(null)],
    ['sending', seen('created'), step(null, 'created')],
    ['sending', seen('dismissed'), step(null)],
    ['sending', seen('replaced'), step(null)],
    ['accepted', seen('open'), step(null, 'failed')],
    ['accepted', seen('created'), step(null, 'created')],
    ['accepted', seen('dismissed'), step(null)],
    ['accepted', seen('replaced'), step(null)],
  ])('moves from %s on %j', (from, event, to) => {
    expect(proposalWaitMachine(from, event)).toEqual(to);
  });

  it.each<[ProposalWait | null, ProposalWaitEvent]>([
    [null, accepted],
    [null, refused],
    [null, seen('created')],
    [null, seen('open')],
    ['sending', sent],
    ['sending', seen('open')],
    ['sending', seen('accepted')],
    ['accepted', sent],
    ['accepted', accepted],
    ['accepted', refused],
    ['accepted', seen('accepted')],
  ])('refuses in %s the event %j', (from, event) => {
    const refused = proposalWaitMachine(from, event);

    expect(refused).toEqual(step(from));
    expect(proposalWaitMachine(from, event)).toBe(refused);
  });
});

describe('observedOf', () => {
  it('sees a created proposal without its task as still accepted', () => {
    expect(observedOf({ state: 'created', taskId: null })).toBe('accepted');
    expect(observedOf({ state: 'created', taskId: 'task_1' })).toBe('created');
    expect(observedOf({ state: 'open', taskId: null })).toBe('open');
  });
});
