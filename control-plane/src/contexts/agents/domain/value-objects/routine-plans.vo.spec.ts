import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import { TooManyRoutinesError } from '@agents/domain/exceptions/too-many-routines.error';
import { RoutinePlans } from '@agents/domain/value-objects/routine-plans.vo';
import { describe, expect, it } from 'vitest';

describe('RoutinePlans', () => {
  const declaring =
    (planned: number, declared: number, routines: number) => () =>
      RoutinePlans.of({ planned, declared }).assertMayDeclare(routines);

  it('has room for 50 routines, those of the app and of Terraform together', () => {
    const plans = (planned: number, declared: number) => () =>
      RoutinePlans.of({ planned, declared }).assertRoomForOne();

    expect(plans(29, 20)).not.toThrow();
    expect(plans(30, 20)).toThrow(TooManyRoutinesError);
    expect(declaring(30, 0, 20)).not.toThrow();
    expect(declaring(30, 0, 21)).toThrow(InvalidAgentError);
  });

  it('lets Terraform declare as many as before or fewer when there are too many already', () => {
    expect(declaring(20, 40, 40)).not.toThrow();
    expect(declaring(20, 40, 39)).not.toThrow();
    expect(declaring(20, 40, 41)).toThrow(InvalidAgentError);
  });

  it('says how many Terraform can declare', () => {
    expect(declaring(0, 0, 51)).toThrow(
      'The routines of an agent must be at most 50.',
    );
    expect(declaring(12, 0, 39)).toThrow(
      'The routines of an agent must be at most 38. An agent can have 50 routines and follow-ups, and this one already has 12 from the app. Declare fewer, or cancel some in the app. Only the person in a private chat can cancel what’s planned there.',
    );
  });

  it('names as many as now when there are too many already', () => {
    expect(declaring(0, 53, 55)).toThrow(
      'The routines of an agent must be at most 53, as many as now. An agent can have 50 routines and follow-ups.',
    );
    expect(declaring(20, 40, 41)).toThrow(
      'must be at most 40, as many as now.',
    );
  });
});
