import type { StandingOnTeam } from '@agents/application/ports/people.port';
import { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import {
  AT_ONCE,
  juno,
  OneAgent,
  RoutinesInMemory,
  SpendsInMemory,
  WakeUpsInMemory,
} from '@agents/application/services/agents-in-memory.fake-spec';
import { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import { RoutineTurns } from '@agents/application/services/routine-turns.service';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import {
  type RoutinePlace,
  WakeUpPlace,
} from '@agents/domain/value-objects/wake-up-place.vo';
import {
  EVERY_MINUTE,
  JUNO,
  minutesAfter,
  NOON,
} from '@agents/domain/woken-agent.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const ANN: StandingOnTeam = {
  teamId: JUNO.teamId,
  workspaceId: JUNO.workspaceId,
  actsOnTeam: true,
  isMember: true,
  isAdmin: false,
};

const FIRST_TURN = WakeUpCause.of({
  kind: 'follow-up',
  key: 'routine:routine_1:1',
  subject: 'Look',
  instruction: 'Look.',
  routine: RoutineId.of('routine_1'),
});

const begun = (place: RoutinePlace = WakeUpPlace.main) => {
  const agents = new OneAgent(juno());
  const routines = new RoutinesInMemory();
  const wakeUps = new WakeUpsInMemory();
  const clock = { now: () => minutesAfter(10), sleep: async () => {} };
  const ceiling = new AgentCeiling(
    agents.port,
    new SpendsInMemory().port,
    clock,
  );
  const turns = new RoutineTurns(
    agents.port,
    { standingOn: async () => ANN, standingsIn: async () => [ANN] },
    ceiling,
    routines.port,
    { after: async () => [] },
    new RequestWakeUps(
      agents.port,
      ceiling,
      wakeUps.port,
      { generate: () => 'wake_1' },
      AT_ONCE,
      clock,
    ),
    EVERY_MINUTE,
    clock,
  );

  return {
    agents,
    routines,
    turns,
    planned: () =>
      routines.port.save(
        Routine.plan({
          id: RoutineId.of('routine_1'),
          agent: JUNO,
          by: RoutineAuthor.of({ kind: 'agent', id: 'run_1' }),
          task: RoutineTask.of({ title: 'Look', instruction: 'Look.' }),
          schedule: RoutineSchedule.once(
            minutesAfter(5),
            null,
            EVERY_MINUTE,
            NOON,
          ),
          place,
          at: NOON,
          calendar: EVERY_MINUTE,
        }),
      ),
  };
};

const lapsed = (began: boolean) =>
  new WakeUpLapsed(
    WakeUpId.of('wake_1'),
    JUNO,
    WakeUpPlace.main,
    [FIRST_TURN],
    began,
    NOON,
  );

describe('RoutineTurns', () => {
  it('takes the turn that is due', async () => {
    const { routines, turns, planned } = begun();

    await planned();
    await turns.processDue();

    expect(routines.first?.state).toBe('finished');
    expect(routines.kinds).toContain('routine.came-due');
  });

  it('takes a follow-up again when no run began, and not when one did', async () => {
    const { routines, turns, planned } = begun();

    await planned();
    await turns.processDue();
    await turns.lapse(lapsed(true));
    expect(routines.first?.state).toBe('finished');

    await turns.lapse(lapsed(false));
    expect(routines.first?.state).toBe('active');
  });

  it('lets a follow-up go with the private chat that is gone', async () => {
    const chat = WakeUpPlace.privateChat('chat_1', UserId.of('ann'));
    const { routines, turns, planned } = begun(chat);

    await planned();
    await turns.processDue();
    await turns.loseConversation(
      new WakeUpCancelled(
        WakeUpId.of('wake_1'),
        JUNO,
        chat,
        [FIRST_TURN],
        'conversation-gone',
        NOON,
      ),
    );

    expect(routines.stored).toEqual([]);
  });

  it('ends one that is due when its agent is gone', async () => {
    const { agents, routines, turns, planned } = begun();

    await planned();
    agents.stored = null;
    await turns.processDue();

    expect(routines.stored).toEqual([]);
    expect(routines.kinds).not.toContain('routine.came-due');
  });
});
