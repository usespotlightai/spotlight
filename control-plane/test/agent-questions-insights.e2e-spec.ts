// What the pages of Insights read about questions that agents had, for every way in which a question can go.
import { isDeepStrictEqual } from 'node:util';

import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordAskingRun } from '@insights/application/services/record-asking-run.service';
import { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { runFilterOf } from '@insights/domain/services/run-filter';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import { RunLocation } from '@insights/domain/value-objects/run-location.vo';
import { DrizzleDeletions } from '@insights/infrastructure/persistence/drizzle/ledgers/deletions.ledger';
import { DrizzleInsightsReader } from '@insights/infrastructure/persistence/drizzle/readers/insights.reader';
import { stationTimeOfOpened } from '@insights/infrastructure/persistence/drizzle/readers/insights/pipeline.sql';
import { taskAction } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import {
  type InsightsHandlers,
  insightsSubscribers,
} from '@insights/presentation/events/insights.subscribers';
import { endOf, WORKSPACE } from '@insights/runs.fake-spec';
import type { Env } from '@platform/config/env.schema';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { DrizzleReading } from '@platform/persistence/drizzle/drizzle.reading';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { projectedInsights } from './support/insights-facts';
import {
  heardOf,
  MINUTE,
  outcomeOf,
  QUESTION_LIVES,
  type QuestionLife,
  type QuestionOutcome,
  REASONS,
  type SaidReason,
  SOME_REASONS,
} from './support/question-lives';

const NOW = new Date('2026-12-29T12:00:00.000Z');
const PERIOD = InsightsPeriod.of('7d', NOW);
const FIRST_ASKED = new Date('2026-12-27T09:00:00.000Z');
const STATION = 'station_1';

let database: TestDatabase;
let reader: DrizzleInsightsReader;
let deliver: (event: DomainEvent) => Promise<void>;
let endedRun: (taskId: string, teamId: string, runId: string) => Promise<void>;

beforeAll(async () => {
  database = await openDatabase('agent_questions_insights');
  const raised: DomainEvent[] = [];
  const context = new DrizzleContext(database.db);
  const insights = projectedInsights(context);
  const dispatched = insights.dispatcher.dispatch;
  const dispatcher: DomainEventDispatcher = insights.dispatcher;

  dispatcher.dispatch = async (events) => {
    raised.push(...events);
    await dispatched(events);
  };

  const recorder = new FactRecorder(new DrizzleDeletions(context));
  const subscribers = insightsSubscribers(
    partial<InsightsHandlers>({
      recordingTaskActions: new RecordTaskAction(
        insights.taskActions,
        recorder,
        context,
      ),
      asking: new RecordAskingRun(insights.records, recorder, context),
      acting: partial<InsightsHandlers['acting']>({
        acted: async () => undefined,
      }),
    }),
  );
  const ours = [
    'insights.record-task-opening',
    'insights.record-inbox-ask',
    'insights.record-asking-run',
    'insights.record-run-whose-question-reached-people',
    'insights.record-question-left-to-people',
    'insights.record-question-taken-by-a-person',
    'insights.record-question-answered-by-agent',
    'insights.record-corrected-agent-answer',
    'insights.record-task-action',
  ];

  deliver = async (event) => {
    for (const each of subscribers) {
      if (ours.includes(each.name) && each.kinds.includes(event.kind)) {
        await each.handle(event, anOutboxRecord());
      }
    }

    for (const each of raised.splice(0)) {
      await deliver(each);
    }
  };
  endedRun = (taskId, teamId, runId) =>
    insights.records.add(
      RunRecord.empty(RunId.of(runId), WORKSPACE).recordEnd(
        RunEnd.of({
          ...endOf({ endedAt: new Date(+FIRST_ASKED + MINUTE) }),
          queuedMs: 0,
          runningMs: 0,
          location: RunLocation.of({
            teamId: TeamId.of(teamId),
            lineId: LineId.of('line_1'),
            stationId: StationId.of(STATION),
            taskId: TaskId.of(taskId),
          }),
        }),
      ),
    );
  reader = new DrizzleInsightsReader(
    new DrizzleReading(
      database.db,
      partial<Env>({ DATABASE_READ_TIMEOUT_MS: 15_000 }),
    ),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const opened = async (
  taskId: string,
  teamId: string,
  at = new Date(+FIRST_ASKED - 60 * MINUTE),
): Promise<void> => {
  await database.db.insert(taskAction).values({
    taskId,
    workspaceId: WORKSPACE.value,
    teamId,
    lineId: 'line_1',
    stationId: STATION,
    openedById: 'user_ada',
    openedAt: at,
    lastActionAt: at,
  });
};

const teamOf = (teamId: string) => ({
  workspaceId: WORKSPACE,
  teamId: TeamId.of(teamId),
  period: PERIOD,
});

const heard = async (
  taskId: string,
  lives: readonly QuestionLife[],
  firstAskedAt = FIRST_ASKED,
  stationId = STATION,
  reasons = SOME_REASONS,
): Promise<void> => {
  for (const [place, life] of lives.entries()) {
    const events = heardOf(
      {
        life,
        askedAt: new Date(+firstAskedAt + place * 120 * MINUTE),
        runId: `${taskId}_run_${place}`,
        reasons,
      },
      { taskId, workspaceId: WORKSPACE.value, stationId },
    );

    for (const event of events) {
      await deliver(event);
    }
  }
};

// As the pages say it: the middle one of the waits.
const spreadOf = (minutes: readonly number[]) => {
  const sorted = [...minutes].sort((one, other) => one - other);
  const middle = (sorted.length - 1) / 2;
  const low = itemAt(sorted, Math.floor(middle));
  const high = itemAt(sorted, Math.ceil(middle));

  return {
    p50:
      low === undefined || high === undefined
        ? null
        : ((low + high) / 2) * MINUTE,
    count: sorted.length,
  };
};

const leftBy = (outcomes: readonly QuestionOutcome[]) =>
  Object.fromEntries(
    REASONS.map((reason) => [
      reason,
      outcomes.filter((each) => each.left && each.because === reason).length,
    ]),
  );

const expectedOf = (outcomes: readonly QuestionOutcome[]) => {
  const people = outcomes.filter((each) => each.reached !== null);
  const waits = people.flatMap((each) =>
    each.ended === null || each.taken ? [] : [each.ended - (each.reached ?? 0)],
  );

  return {
    asks: people.length,
    unanswered: people.filter((each) => each.ended === null).length,
    toAnswer: spreadOf(
      people.flatMap((each) =>
        each.personAnsweredAfter === null ? [] : [each.personAnsweredAfter],
      ),
    ),
    inbox: spreadOf(waits),
    waited: waits.reduce((sum, each) => sum + each, 0) * MINUTE,
    agentAnswers: {
      answered: outcomes.filter((each) => each.answeredByAgentAlone).length,
      left: leftBy(outcomes),
      leftUnknown: outcomes.filter((each) => each.left && each.because === null)
        .length,
      corrected: outcomes.filter((each) => each.corrected).length,
    },
  };
};

const shownOf = async (teamId: string) => {
  const team = teamOf(teamId);
  const { load, agentAnswers } = await reader.peopleCounts(team);
  const { current } = await reader.flowCounts(team);
  const inbox = current.inbox.find((each) => each.stationId === STATION);

  expect(inbox?.asks ?? 0).toBe(load.current.asks);
  expect(inbox?.unanswered ?? 0).toBe(load.current.unanswered);

  return {
    asks: load.current.asks,
    unanswered: load.current.unanswered,
    toAnswer: {
      p50: load.current.toAnswer.p50,
      count: load.current.toAnswer.count,
    },
    inbox: { p50: inbox?.inbox.p50 ?? null, count: inbox?.inbox.count ?? 0 },
    agentAnswers,
  };
};

const waitedInTaskToMerge = async (teamId: string, taskId: string) => {
  const result = await database.db.execute<{ inbox: number }>(sql`
    with opened as (select ${taskId}::text as task_id)
    select station_time.inbox
    from (${stationTimeOfOpened(teamOf(teamId))}) as station_time
  `);

  return result.rows.map((each) => each.inbox);
};

const NO_FILTER = runFilterOf(
  {
    lineId: null,
    stationId: null,
    outcome: null,
    harness: null,
    model: { kind: 'any' },
    repository: { kind: 'any' },
    fingerprint: null,
    taskIds: null,
    taskId: null,
    personId: null,
    day: null,
    week: null,
    skillEnabled: null,
    skillUsed: null,
    server: null,
    serverFailed: null,
    failedAfter: null,
    dismissedTool: null,
    dismissedServer: { kind: 'any' },
    pullRequestState: null,
    humanAction: null,
    resolution: null,
    asked: false,
  },
  PERIOD.current,
);

const askedRuns = async (
  teamId: string,
  asked: { readonly from: Date; readonly to: Date } = PERIOD.current,
) => {
  const window = { ...PERIOD.current };
  const listed = await reader.runPage({
    window: {
      workspaceId: WORKSPACE,
      teamId: TeamId.of(teamId),
      ...window,
    },
    filter: { ...NO_FILTER, askedWithin: { from: asked.from, to: asked.to } },
    offset: 0,
    limit: 10,
  });

  return listed.runs.map((each) => each.runId);
};

// The next question of a task ends what counts for the one before. The oracle insights-agent-questions puts every life after
// every other one.
const NEXT_LIVES: readonly QuestionLife[] = [
  ['asks people', 'a person answers'],
  ['asks its agent'],
  ['asks its agent', 'the agent leaves it to people', 'a person answers'],
];

describe('questions that agents of the team had, on the pages of Insights', () => {
  it.each(
    QUESTION_LIVES.map((life, place) => ({
      life,
      named: life.join(', '),
      place,
    })),
  )(
    'counts a question once and for the side that had it: $named',
    async ({ life, place }) => {
      const teamId = `team_one_${place}`;
      const taskId = `task_one_${place}`;

      await opened(taskId, teamId);
      await endedRun(taskId, teamId, `${taskId}_run_0`);
      await heard(taskId, [life]);

      const { waited, ...expected } = expectedOf([outcomeOf(life)]);
      const reached = outcomeOf(life).reached !== null;

      expect(await shownOf(teamId)).toEqual(expected);
      expect(await waitedInTaskToMerge(teamId, taskId)).toEqual([waited]);
      expect(await askedRuns(teamId)).toEqual(
        reached ? [`${taskId}_run_0`] : [],
      );
      expect(
        (
          await database.db.execute(
            sql`select asked from run_fact where task_id = ${taskId}`,
          )
        ).rows,
      ).toEqual([{ asked: reached }]);
    },
  );

  it('counts the questions of a task apart, whatever became of the one before', async () => {
    const wrong: unknown[] = [];

    for (const [one, first] of QUESTION_LIVES.entries()) {
      const teamId = `team_two_${one}`;

      for (const [other, second] of NEXT_LIVES.entries()) {
        const taskId = `task_two_${one}_${other}`;

        await opened(taskId, teamId);
        await heard(taskId, [first, second]);
      }

      const { waited: _waited, ...expected } = expectedOf(
        NEXT_LIVES.flatMap((second) => [outcomeOf(first), outcomeOf(second)]),
      );
      const shown = await shownOf(teamId);

      if (!isDeepStrictEqual(shown, expected)) {
        wrong.push({ first, shown, expected });
      }
    }

    expect(wrong).toEqual([]);
  }, 120_000);

  it('counts a question in the period in which people got it', async () => {
    const teamId = 'team_period';
    const justBefore = new Date(+PERIOD.current.from - 5 * MINUTE);

    await opened('task_period', teamId, new Date(+justBefore - MINUTE));
    await heard(
      'task_period',
      [['asks its agent', 'the agent leaves it to people', 'a person answers']],
      justBefore,
    );

    const { load, agentAnswers } = await reader.peopleCounts(teamOf(teamId));

    expect(load.previous.asks).toBe(0);
    expect(load.current).toMatchObject({
      asks: 1,
      unanswered: 0,
      askedTaskIds: ['task_period'],
      toAnswer: { p50: 15 * MINUTE, count: 1 },
    });
    expect(agentAnswers).toEqual({
      answered: 0,
      left: { ...leftBy([]), 'too-late': 1 },
      leftUnknown: 0,
      corrected: 0,
    });
  });

  describe('at the edge of a period', () => {
    const EDGE = PERIOD.current.from;
    const LEFT: QuestionLife = [
      'asks its agent',
      'the agent leaves it to people',
    ];
    const CORRECTED: QuestionLife = [
      'asks its agent',
      'an agent answers',
      'a person corrects the agent',
    ];
    const minutesBefore = (edge: Date, minutes: number) =>
      new Date(+edge - minutes * MINUTE);
    const askedBefore = async (
      name: string,
      life: QuestionLife,
      minutes: number,
      edge = EDGE,
    ) => {
      const asked = minutesBefore(edge, minutes);

      await opened(`task_${name}`, `team_${name}`, minutesBefore(asked, 1));
      await heard(`task_${name}`, [life], asked);

      return teamOf(`team_${name}`);
    };

    // An agent answers after 40 minutes, and a person corrects it after 50.
    it.each([
      { minutes: 51, answered: 0, corrected: 0 },
      { minutes: 50, answered: 0, corrected: 1 },
      { minutes: 41, answered: 0, corrected: 1 },
      { minutes: 40, answered: 1, corrected: 1 },
      { minutes: 0, answered: 1, corrected: 1 },
    ])(
      'counts an answer and its correction each when it happened: asked $minutes minutes before',
      async ({ minutes, answered, corrected }) => {
        const team = await askedBefore(`edge_${minutes}`, CORRECTED, minutes);

        expect((await reader.peopleCounts(team)).agentAnswers).toEqual({
          answered,
          left: leftBy([]),
          leftUnknown: 0,
          corrected,
        });
      },
    );

    // An agent leaves it to people after 15 minutes.
    it.each([
      { minutes: 16, before: 1, now: 0 },
      { minutes: 15, before: 0, now: 1 },
    ])(
      'counts a question for people and for its station when they got it: asked $minutes minutes before',
      async ({ minutes, before, now }) => {
        const team = await askedBefore(
          `reached_${minutes}`,
          [...LEFT, 'a person answers'],
          minutes,
        );
        const { load, agentAnswers } = await reader.peopleCounts(team);
        const flow = await reader.flowCounts(team);
        const asksIn = (part: typeof flow.current) =>
          part.inbox.map((each) => each.asks);

        expect([load.previous.asks, load.current.asks]).toEqual([before, now]);
        expect(agentAnswers.left['too-late']).toBe(now);
        expect(asksIn(flow.previous)).toEqual(before ? [1] : []);
        expect(asksIn(flow.current)).toEqual(now ? [1] : []);
      },
    );

    it('counts a question that people got in the period before, asked before that', async () => {
      const team = await askedBefore('older', LEFT, 5, PERIOD.previous.from);

      expect((await reader.peopleCounts(team)).load.previous.asks).toBe(1);
    });

    it('lists the runs whose question people got in the period', async () => {
      const asked = minutesBefore(EDGE, 5);
      const reached = new Date(+asked + 15 * MINUTE);

      await endedRun('task_drill', 'team_drill', 'task_drill_run_0');
      await askedBefore('drill', LEFT, 5);

      const found = ['task_drill_run_0'];

      expect(await askedRuns('team_drill')).toEqual(found);
      expect(
        await askedRuns('team_drill', { from: asked, to: reached }),
      ).toEqual([]);
      expect(
        await askedRuns('team_drill', {
          from: reached,
          to: new Date(+reached + 1),
        }),
      ).toEqual(found);
    });
  });

  // Each as often as its place, so that no two are taken for each other.
  it('counts each question once, by why people got it', async () => {
    const teamId = 'team_reasons';
    const life: QuestionLife = [
      'asks its agent',
      'the agent leaves it to people',
      'a person answers',
    ];
    const said: readonly SaidReason[] = [
      ...REASONS,
      'a reason of a newer server',
      null,
    ];
    const outcomes: QuestionOutcome[] = [];

    for (const [place, reason] of said.entries()) {
      const reasons = {
        ...SOME_REASONS,
        'the agent leaves it to people': reason,
      };

      for (let time = 0; time <= place; time++) {
        const taskId = `task_reason_${place}_${time}`;

        await opened(taskId, teamId);
        await heard(taskId, [life], FIRST_ASKED, STATION, reasons);
        outcomes.push(outcomeOf(life, reasons));
      }
    }

    const { waited: _waited, ...expected } = expectedOf(outcomes);
    const shown = await shownOf(teamId);

    expect(shown).toEqual(expected);
    expect(shown.agentAnswers.leftUnknown).toBe(23);
    expect(
      Object.values(shown.agentAnswers.left).reduce(
        (sum, each) => sum + each,
        shown.agentAnswers.leftUnknown,
      ),
    ).toBe(78);
  });

  it('knows no reason for what was stored before there was one', async () => {
    await opened('task_before', 'team_before');
    await heard('task_before', [
      ['asks its agent', 'the agent leaves it to people'],
    ]);
    await database.db.execute(sql`
      update task_action
      set question_handlings = jsonb_build_array((question_handlings->0) - 'leftBecause')
      where task_id = 'task_before'
    `);
    // It is read and written again.
    for (const event of heardOf(
      {
        life: ['a person sends the work back'],
        askedAt: FIRST_ASKED,
        runId: 'run_before',
      },
      {
        taskId: 'task_before',
        workspaceId: WORKSPACE.value,
        stationId: STATION,
      },
    )) {
      await deliver(event);
    }

    expect((await shownOf('team_before')).agentAnswers).toEqual({
      answered: 0,
      left: leftBy([]),
      leftUnknown: 1,
      corrected: 0,
    });
  });

  it('counts a question for the station that asked it, not for the one at which the task was opened', async () => {
    await opened('task_station', 'team_station');
    await heard(
      'task_station',
      [['asks people', 'a person answers']],
      FIRST_ASKED,
      'station_2',
    );

    const { current } = await reader.flowCounts(teamOf('team_station'));

    expect(
      current.inbox.map(({ stationId, asks }) => ({ stationId, asks })),
    ).toEqual([{ stationId: 'station_2', asks: 1 }]);
  });

  it('counts no question of an agent that it hears nothing more of than that agent’s answer and its correction', async () => {
    await opened('task_unasked', 'team_unasked');
    await heard('task_unasked', [
      ['an agent answers', 'a person corrects the agent'],
      // Another question, which it does hear of.
      ['asks people'],
    ]);

    const { waited: _waited, ...other } = expectedOf([
      outcomeOf(['asks people']),
    ]);

    expect(await shownOf('team_unasked')).toEqual(other);
  });

  // Rows from before agents answered, and those of an older server.
  it('reads what is stored without a word of agents as it always did', async () => {
    const minutes = [0, 10, 20];
    const some = minutes.reduce<readonly (readonly number[])[]>(
      (sets, minute) => [...sets, ...sets.map((set) => [...set, minute])],
      [[]],
    );
    const waits: { asks: number; unanswered: number; answers: number[] } = {
      asks: 0,
      unanswered: 0,
      answers: [],
    };
    const at = (minute: number): string =>
      new Date(+FIRST_ASKED + minute * MINUTE).toISOString();

    for (const asks of some) {
      for (const actions of some) {
        await database.db.execute(sql`
          insert into task_action
            (task_id, workspace_id, team_id, line_id, station_id, opened_at, last_action_at, asks, actions)
          values (
            ${`task_old_${asks.join('_')}-${actions.join('_')}`}, ${WORKSPACE.value}, 'team_old', 'line_1', ${STATION},
            ${at(-1)}::timestamptz, ${at(20)}::timestamptz,
            ${JSON.stringify(asks.map((each) => ({ stationId: STATION, at: at(each) })))}::jsonb,
            ${JSON.stringify(actions.map((each) => ({ stationId: STATION, at: at(each), by: 'user_ada', kind: 'answered' })))}::jsonb
          )
        `);

        for (const [place, asked] of asks.entries()) {
          const next = asks[place + 1] ?? Infinity;
          const answer = actions.find((each) => each >= asked && each < next);

          waits.asks += 1;

          if (answer === undefined) {
            waits.unanswered += 1;
          } else {
            waits.answers.push(answer - asked);
          }
        }
      }
    }

    expect(await shownOf('team_old')).toEqual({
      asks: waits.asks,
      unanswered: waits.unanswered,
      toAnswer: spreadOf(waits.answers),
      inbox: spreadOf(waits.answers),
      agentAnswers: {
        answered: 0,
        left: leftBy([]),
        leftUnknown: 0,
        corrected: 0,
      },
    });
  });
});
