import { OutsideHappenings } from '@agents/application/services/outside-happenings.service';
// What a routine that waits for an outside event hears of the tasks that Spotlight has for it.
//
//   a line of the team made a task of it                      // → the routine names that task
//   a line of another team made a task of it                  // → the routine names none
//   no line made a task of it                                 // → the routine wakes up as before, and names none
//   the event comes from a task that an agent started         // → nobody wakes up
import type { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const MADE_BY = [
  'nobody',
  'our line',
  'two of our lines',
  'the other team',
  'both teams',
] as const;
const FROM = ['outside', 'a task of an agent'] as const;

interface History {
  readonly madeBy: (typeof MADE_BY)[number];
  readonly from: (typeof FROM)[number];
}

interface Owed {
  readonly ours: readonly string[] | null;
  readonly theirs: readonly string[] | null;
}

const OWED: Readonly<Record<History['madeBy'], Owed>> = {
  nobody: { ours: [], theirs: [] },
  'our line': { ours: ['task_1'], theirs: [] },
  'two of our lines': { ours: ['task_1', 'task_2'], theirs: [] },
  'the other team': { ours: [], theirs: ['task_9'] },
  'both teams': { ours: ['task_1'], theirs: ['task_9'] },
};

const TASKS: Readonly<
  Record<History['madeBy'], readonly (readonly [string, string])[]>
> = {
  nobody: [],
  'our line': [['task_1', 'ours']],
  'two of our lines': [
    ['task_1', 'ours'],
    ['task_2', 'ours'],
  ],
  'the other team': [['task_9', 'theirs']],
  'both teams': [
    ['task_1', 'ours'],
    ['task_9', 'theirs'],
  ],
};

const WORKSPACE = WorkspaceId.of('ws_1');
const EVENT = 'sentry.issue.created';

const routineOf = (team: string): Routine =>
  Routine.declare({
    id: RoutineId.of(`routine_${team}`),
    agent: {
      id: AgentId.of(`agent_${team}`),
      workspaceId: WORKSPACE,
      teamId: TeamId.of(team),
    },
    definition: RoutineDefinition.of({
      key: 'issues',
      trigger: RoutineTrigger.event({ event: EVENT }),
      instruction: 'Look for the cause.',
    }),
    version: 1,
    at: new Date('2027-01-04T12:00:00.000Z'),
    calendar: new CronRoutineCalendar(),
  });

const RULE = 'each routine hears of the open tasks of its own team';
const APART = 'the tasks are told apart from the text from outside';

oracleProperty({
  id: 'agent-routine-event-tasks',
  law: {
    statement:
      'A routine that an outside event wakes is told the open tasks of its own team that the event is about, and never those of another team. Without such a task it wakes up all the same. The tasks are no facts of the event, so they decide neither whether it wakes nor what counts as the same event. An event from a task of an agent wakes nobody.',
    authority:
      "The owner's plan for one voice in a line: when an event matches a line and a routine, the run of the routine is told which task the line made of it, so that the same work does not start twice.",
    limits:
      'Which tasks an event is about is in line-agents.e2e-spec.ts. What the agent reads is in waking-up.spec.ts.',
  },
  owns: [
    'src/contexts/agents/application/services/outside-happenings.service.ts#OutsideHappenings.arrived',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.causeFor',
  ],
  histories: MADE_BY.flatMap((madeBy) =>
    FROM.map((from): History => ({ madeBy, from })),
  ),
  label: ({ madeBy, from }) =>
    `${madeBy} made a task of it; it comes from ${from}`,
  model: ({ madeBy, from }): Owed =>
    from === 'outside' ? OWED[madeBy] : { ours: null, theirs: null },
  driver: noting(async ({ madeBy, from }, observe) => {
    const woken = new Map<string, WakeUpCause>();
    const happenings = new OutsideHappenings(
      partial<RoutineRepository>({
        waitingFor: async () => [routineOf('ours'), routineOf('theirs')],
      }),
      partial<RequestWakeUps>({
        request: async (agent, _place, cause) => {
          woken.set(agent.value, cause);
          return 'waiting';
        },
      }),
    );

    await happenings.arrived({
      workspaceId: WORKSPACE,
      teamIds: [TeamId.of('ours'), TeamId.of('theirs')],
      event: EVENT,
      facts: { issue: 'ABC-1' },
      key: 'occurrence_1',
      causedByTask: from === 'a task of an agent',
      openTasks: async () =>
        TASKS[madeBy].map(([id, team]) => ({
          id: TaskId.of(id),
          teamId: TeamId.of(team),
        })),
    });

    const told = (team: string) =>
      woken.get(`agent_${team}`)?.happened?.tasks ?? null;

    observe('told', { ours: told('ours'), theirs: told('theirs') });
    observe(
      'apart',
      [...woken].every(
        ([, { key, happened }]) =>
          key.endsWith(':occurrence_1') &&
          JSON.stringify(happened?.facts) === '{"issue":"ABC-1"}',
      ),
    );
  }),
  check: (_history, observations, owed): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('told', RULE, seen(observations, 'told'), owed) ??
    differs('apart', APART, seen(observations, 'apart'), true) ??
    pass,
  calibrations: [
    {
      name: 'a routine hears of the task of another team',
      law: RULE,
      history: { enumerated: 0 },
      corrupt: saying('told', { ours: ['task_9'], theirs: ['task_9'] }),
    },
    {
      name: 'the task is one of the facts',
      law: APART,
      history: { enumerated: 0 },
      corrupt: saying('apart', false),
    },
  ],
});
