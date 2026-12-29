import {
  AT_ONCE,
  juno,
  OneAgent,
  RoutinesInMemory,
} from '@agents/application/services/agents-in-memory.fake-spec';
import { DeclaredRoutines } from '@agents/application/services/declared-routines.service';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { EVERY_MINUTE, JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import { describe, expect, it } from 'vitest';

const redMain = (instruction: string) =>
  RoutineDefinition.of({
    key: 'red-main',
    trigger: RoutineTrigger.event({ event: 'github.checks.failed', match: {} }),
    instruction,
  });

const begun = () => {
  const agents = new OneAgent(juno({ routines: [redMain('Look.')] }));
  const routines = new RoutinesInMemory();
  let made = 0;
  const declared = new DeclaredRoutines(
    agents.port,
    routines.port,
    EVERY_MINUTE,
    { generate: () => `routine_${(made += 1)}` },
    AT_ONCE,
    { now: () => NOON, sleep: async () => {} },
  );

  return {
    agents,
    routines,
    follow: () => declared.follow(JUNO.id),
  };
};

describe('DeclaredRoutines', () => {
  it('makes, changes and ends the routines that the agent declares', async () => {
    const { agents, routines, follow } = begun();

    await follow();
    await follow();
    expect(routines.kinds).toEqual(['routine.changed']);

    agents.stored = juno({ routines: [redMain('Look again.')], version: 2 });
    await follow();
    expect(routines.first?.task.instruction).toBe('Look again.');
    expect(routines.first?.id.value).toBe('routine_1');

    agents.stored = juno({ version: 3 });
    await follow();
    expect(routines.stored).toEqual([]);
    expect(routines.kinds).toContain('routine.cancelled');
  });

  it('takes the declaration as it is once it holds the agent, not as it was read before', async () => {
    const { agents, routines, follow } = begun();

    await follow();
    agents.port.withId = async () =>
      juno({ routines: [redMain('Old.')], version: 4 });
    agents.stored = juno({ routines: [redMain('New.')], version: 5 });
    await follow();

    expect(routines.first?.task.instruction).toBe('New.');
    expect(routines.first?.declaredIn).toBe(5);
  });

  it('brings back none for an agent that is gone', async () => {
    const { agents, routines, follow } = begun();

    agents.port.withId = async () => juno({ routines: [redMain('Look.')] });
    agents.stored = null;
    await follow();

    expect(routines.stored).toEqual([]);
  });
});
