import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { MalformedLifecycleError } from '@shared-kernel/domain/exceptions/malformed-lifecycle.error';
import {
  lifecycle,
  type Refusal,
  type StateOf,
} from '@shared-kernel/domain/lifecycle';
import { describe, expect, expectTypeOf, it } from 'vitest';

class DoorRefusedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly refusal: Refusal<string, string>) {
    super(`${refusal.event} from ${refusal.from}`);
  }
}

const DOOR = lifecycle(
  {
    name: 'door',
    states: ['closed', 'open', 'locked', 'gone'],
    initial: ['closed'],
    transitions: {
      open: { from: ['closed'], to: 'open' },
      close: { from: ['open'], to: 'closed' },
      lock: { from: ['closed'], to: 'locked' },
      unlock: { from: ['locked'], to: 'closed' },
      remove: { from: ['closed', 'open', 'locked', 'gone'], to: 'gone' },
    },
  },
  (refusal) => new DoorRefusedError(refusal),
);

describe('lifecycle', () => {
  it('moves along a declared transition', () => {
    expect(DOOR.next('open', 'closed')).toBe('open');
    expect(DOOR.can('lock', 'closed')).toBe(true);
  });

  it('refuses a transition from a state it does not leave', () => {
    expect(DOOR.can('open', 'locked')).toBe(false);
    expect(() => DOOR.next('open', 'locked')).toThrow(
      expect.objectContaining({
        refusal: {
          lifecycle: 'door',
          event: 'open',
          from: 'locked',
          allowed: ['closed'],
        },
      }),
    );
  });

  it('refuses with the error a caller names', () => {
    class LockedError extends DomainError {
      readonly kind = 'conflict' as const;
    }

    expect(() =>
      DOOR.next('open', 'locked', () => new LockedError('front door')),
    ).toThrow(new LockedError('front door'));
  });

  it('counts a state that only returns to itself as terminal', () => {
    expect(DOOR.next('remove', 'gone')).toBe('gone');
    expect(DOOR.isTerminal('locked')).toBe(false);
  });

  it('knows its terminal states and the events each state takes', () => {
    expect(DOOR.terminal).toEqual(['gone']);
    expect(DOOR.isTerminal('gone')).toBe(true);
    expect(DOOR.eventsFrom('closed')).toEqual(['open', 'lock', 'remove']);
    expect(DOOR.eventsFrom('gone')).toEqual(['remove']);
  });

  it('refuses a move that lands on another state than its event leads to', () => {
    expect(() => DOOR.arrived('open', 'open', 'open')).not.toThrow();
    expect(() => DOOR.arrived('lock', 'locked', 'closed')).toThrow(
      new InconsistentStateError(
        'door',
        'moved to closed when lock leads to locked',
      ),
    );
  });

  it('refuses a definition with a state nothing reaches', () => {
    expect(() =>
      lifecycle(
        {
          name: 'stuck',
          states: ['a', 'b', 'c'],
          initial: ['a'],
          transitions: { go: { from: ['a'], to: 'b' } },
        },
        (refusal) => new DoorRefusedError(refusal),
      ),
    ).toThrow(new MalformedLifecycleError('stuck', 'cannot reach state c'));
  });

  it('refuses a definition with an unknown state', () => {
    expect(() =>
      lifecycle(
        {
          name: 'typo',
          states: ['a', 'b'] as string[],
          initial: ['a'],
          transitions: { go: { from: ['a'], to: 'z' } },
        },
        (refusal) => new DoorRefusedError(refusal),
      ),
    ).toThrow(/unknown state z/);
  });

  it('types a state that carries only its own data', () => {
    type Door = StateOf<
      'closed' | 'open' | 'locked',
      { closed: object; open: { since: Date }; locked: { by: string } }
    >;

    const open: Door = { kind: DOOR.next('open', 'closed'), since: new Date() };
    const locked: Door = {
      kind: DOOR.next('lock', 'closed'),
      // @ts-expect-error a locked door carries who locked it, not since when it is open
      since: new Date(),
    };

    expect([open.kind, locked.kind]).toEqual(['open', 'locked']);
    expectTypeOf<Extract<Door, { kind: 'locked' }>>().toEqualTypeOf<
      {
        readonly kind: 'locked';
      } & Readonly<{ by: string }>
    >();
  });
});
