import { TooManyRoutinesError } from '@agents/domain/exceptions/too-many-routines.error';
import { RoutinePlans } from '@agents/domain/value-objects/routine-plans.vo';
import { describe, expect, it } from 'vitest';

describe('RoutinePlans', () => {
  it('has room for 50 routines', () => {
    expect(() => RoutinePlans.of(49).assertRoomForOne()).not.toThrow();
    expect(() => RoutinePlans.of(50).assertRoomForOne()).toThrow(
      TooManyRoutinesError,
    );
  });
});
