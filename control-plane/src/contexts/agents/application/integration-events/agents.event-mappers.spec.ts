import { AGENTS_EVENT_MAPPERS } from '@agents/application/integration-events/agents.event-mappers';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import {
  causeOf,
  EVERY_MINUTE,
  JUNO,
  NOON,
} from '@agents/domain/woken-agent.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { describe, expect, it } from 'vitest';

const published = (events: readonly DomainEvent[]) =>
  events.flatMap((event) =>
    AGENTS_EVENT_MAPPERS.filter((each) => each.from === event.kind).map(
      (each) => each.map(event, new Date()),
    ),
  );

const OF_JUNO = { agentId: 'agent_1', workspaceId: 'ws_1', teamId: 'team_1' };

const wakeUpAt = (place: WakeUpPlace) =>
  WakeUp.request({
    id: WakeUpId.of('wake_1'),
    agent: JUNO,
    place,
    cause: causeOf('a'),
    at: NOON,
  });

describe('AGENTS_EVENT_MAPPERS', () => {
  it('names the question that a wake-up is for, and trusts its text as the task does', () => {
    expect(
      published(
        wakeUpAt(WakeUpPlace.question('task_1:3')).admit(0, NOON).pullEvents(),
      ),
    ).toMatchObject([
      { place: { kind: 'question', reference: 'task_1:3' }, trust: 'internal' },
    ]);
  });

  it('publishes an admitted wake-up with its place, its causes and what its text can be trusted with', () => {
    expect(
      published(wakeUpAt(WakeUpPlace.main).admit(0, NOON).pullEvents()),
    ).toEqual([
      {
        kind: 'agents.wake-up-admitted.v1',
        wakeUpId: 'wake_1',
        ...OF_JUNO,
        place: { kind: 'main', reference: null },
        causes: [
          {
            kind: 'task-ended',
            key: 'a',
            subject: 'Task a',
            instruction: null,
            late: false,
            happened: null,
          },
        ],
        trust: WakeUpPlace.main.trust,
      },
    ]);
  });

  it('publishes which open tasks an outside event is about', () => {
    const happened = {
      event: 'sentry.issue.created',
      facts: { issue: 'ABC-1' },
      tasks: ['task_1'],
    };

    expect(
      published(
        WakeUp.request({
          id: WakeUpId.of('wake_1'),
          agent: JUNO,
          place: WakeUpPlace.main,
          cause: WakeUpCause.of({
            kind: 'routine',
            key: 'issues',
            subject: 'issues',
            instruction: null,
            happened,
          }),
          at: NOON,
        })
          .admit(0, NOON)
          .pullEvents(),
      ),
    ).toMatchObject([{ causes: [{ happened }] }]);
  });

  it('publishes why a wake-up was refused', () => {
    expect(
      published(
        wakeUpAt(WakeUpPlace.main).refuse('at-ceiling', NOON).pullEvents(),
      ),
    ).toMatchObject([
      { kind: 'agents.wake-up-refused.v1', because: 'at-ceiling' },
    ]);
  });

  it.each(['agent-gone', 'conversation-gone'] as const)(
    'publishes why a wake-up was cancelled: %s',
    (because) => {
      const cancelled = wakeUpAt(WakeUpPlace.main).cancel(because, NOON);

      expect(published(cancelled.pullEvents())).toMatchObject([
        { kind: 'agents.wake-up-cancelled.v1', because },
      ]);
    },
  );

  it('publishes a cancelled and a lapsed wake-up, and none that ended', () => {
    const admitted = () => wakeUpAt(WakeUpPlace.main).admit(0, NOON);
    const kinds = (wakeUp: WakeUp) =>
      published(wakeUp.pullEvents()).map((each) => each?.kind);

    expect(kinds(admitted().cancel('agent-gone', NOON))).toContain(
      'agents.wake-up-cancelled.v1',
    );
    expect(kinds(admitted().lapse({ began: false, at: NOON }))).toContain(
      'agents.wake-up-lapsed.v1',
    );
    expect(kinds(admitted().end('quiet', NOON))).toEqual([
      'agents.wake-up-admitted.v1',
    ]);
  });

  it('publishes a ceiling that is reached with its month, and one that is lifted as an agent that is active again', () => {
    const agent = (dollars: number) => ({
      name: AgentName.of('Juno'),
      managedBy: 'app' as const,
      monthlyCeiling: MonthlyCeiling.of(dollars),
    });
    const spend = AgentSpend.start({
      agentId: JUNO.id,
      workspaceId: JUNO.workspaceId,
      teamId: JUNO.teamId,
      month: SpendingMonth.at(NOON),
    })
      .reserve('w', NOON)
      .settle(
        'w',
        RunPrice.of({ amount: 5, currency: 'USD' }, { calls: 0, cost: null }),
        NOON,
      )
      .weigh(agent(5), NOON)
      .weigh(agent(9), NOON);

    expect(published(spend.pullEvents())).toEqual([
      {
        kind: 'agents.ceiling-reached.v1',
        ...OF_JUNO,
        name: 'Juno',
        month: '2027-01',
        ceiling: 5,
        managedBy: 'app',
      },
      {
        kind: 'agents.agent-active-again.v1',
        ...OF_JUNO,
        at: NOON.toISOString(),
      },
    ]);

    const near = AgentSpend.start({
      agentId: JUNO.id,
      workspaceId: JUNO.workspaceId,
      teamId: JUNO.teamId,
      month: SpendingMonth.at(NOON),
    })
      .reserve('w', NOON)
      .settle(
        'w',
        RunPrice.of({ amount: 4, currency: 'USD' }, { calls: 0, cost: null }),
        NOON,
      )
      .weigh(agent(5), NOON)
      .weigh(agent(9), NOON);

    expect(published(near.pullEvents())).toEqual([
      {
        kind: 'agents.agent-rest-began.v1',
        ...OF_JUNO,
        name: 'Juno',
        month: '2027-01',
        ceiling: 5,
        managedBy: 'app',
        at: NOON.toISOString(),
      },
      {
        kind: 'agents.agent-rest-ended.v1',
        ...OF_JUNO,
        at: NOON.toISOString(),
      },
    ]);
  });

  it('publishes a cancelled routine with who cancelled it', () => {
    const routine = Routine.plan({
      id: RoutineId.of('routine_1'),
      agent: JUNO,
      by: RoutineAuthor.of({ kind: 'agent', id: 'run_1' }),
      task: RoutineTask.of({ title: 'Look', instruction: 'Look at main.' }),
      schedule: RoutineSchedule.repeating('* * * * *', null, EVERY_MINUTE),
      place: WakeUpPlace.main,
      at: NOON,
      calendar: EVERY_MINUTE,
    }).cancel(RoutineAuthor.of({ kind: 'person', id: 'ann' }), NOON);

    expect(published(routine.pullEvents())).toEqual([
      {
        kind: 'agents.routine-cancelled.v1',
        routineId: 'routine_1',
        ...OF_JUNO,
        place: { kind: 'main', reference: null },
        title: 'Look',
        by: { kind: 'person', id: 'ann' },
      },
    ]);
  });
});
