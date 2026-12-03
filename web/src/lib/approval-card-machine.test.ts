import { describe, expect, it } from 'vitest';

import {
  type ApprovalCard,
  type ApprovalCardEvent,
  approvalCardMachine,
  editsOf,
  VIEWING,
} from '@/lib/approval-card-machine';

const editing: ApprovalCard = { mode: 'editing', edits: { body: 'Hi' } };
const dismissing: ApprovalCard = { mode: 'dismissing', reason: 'Not now' };

const edit: ApprovalCardEvent = { type: 'edit' };
const dismiss: ApprovalCardEvent = { type: 'dismiss' };
const cancel: ApprovalCardEvent = { type: 'cancel' };
const decided: ApprovalCardEvent = { type: 'decided' };
const changed: ApprovalCardEvent = {
  type: 'changed',
  name: 'title',
  value: 'Fix',
};
const reasoned: ApprovalCardEvent = { type: 'reasoned', reason: 'Wrong repo' };

describe('approvalCardMachine', () => {
  it.each<[ApprovalCard, ApprovalCardEvent, ApprovalCard]>([
    [VIEWING, edit, { mode: 'editing', edits: {} }],
    [VIEWING, dismiss, { mode: 'dismissing', reason: '' }],
    [
      editing,
      changed,
      { mode: 'editing', edits: { body: 'Hi', title: 'Fix' } },
    ],
    [editing, cancel, VIEWING],
    [dismissing, reasoned, { mode: 'dismissing', reason: 'Wrong repo' }],
    [dismissing, cancel, VIEWING],
    [editing, decided, VIEWING],
    [dismissing, decided, VIEWING],
  ])('moves from %j on %j', (from, event, to) => {
    expect(approvalCardMachine(from, event)).toEqual(to);
  });

  it.each<[ApprovalCard, ApprovalCardEvent]>([
    [VIEWING, cancel],
    [VIEWING, decided],
    [VIEWING, changed],
    [VIEWING, reasoned],
    [editing, edit],
    [editing, dismiss],
    [editing, reasoned],
    [dismissing, edit],
    [dismissing, dismiss],
    [dismissing, changed],
  ])('refuses in %j the event %j', (from, event) => {
    expect(approvalCardMachine(from, event)).toBe(from);
  });

  it('has edits only while editing', () => {
    expect(editsOf(editing)).toEqual({ body: 'Hi' });
    expect(editsOf(VIEWING)).toEqual({});
    expect(editsOf(dismissing)).toEqual({});
  });
});
