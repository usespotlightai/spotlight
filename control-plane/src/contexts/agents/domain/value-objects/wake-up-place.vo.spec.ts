import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const ADA = UserId.of('user_ada');

describe('WakeUpPlace', () => {
  it('shows a thread to the whole team, and a private chat to its person', () => {
    expect(WakeUpPlace.thread('chat_1').isSeenBy(null)).toBe(true);
    expect(WakeUpPlace.privateChat('chat_1', ADA).isSeenBy(ADA)).toBe(true);
    expect(WakeUpPlace.privateChat('chat_1', ADA).isSeenBy(null)).toBe(false);
  });

  it.each([
    { kind: 'main', reference: 'chat_1', personId: null },
    { kind: 'thread', reference: null, personId: null },
    { kind: 'thread', reference: 'chat_1', personId: 'user_ada' },
    { kind: 'private', reference: 'chat_1', personId: null },
  ] as const)('refuses a stored place that cannot be: %o', (stored) => {
    expect(() => WakeUpPlace.rehydrate(stored)).toThrow('wake-up place');
  });
});
