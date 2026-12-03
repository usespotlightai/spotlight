import { randomUUID } from 'node:crypto';

import {
  RUN_ACCEPTANCE,
  type RunAcceptancePort,
} from '@insights/application/ports/run-acceptance.port';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TaskActedOn } from '@work/domain/events/task-acted-on.event';
import type { ActionKind } from '@work/domain/value-objects/action-kind';
import { CalledTool } from '@work/domain/value-objects/called-tool.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Answer, openApp, served, TEST_USER_HEADER } from './support/app';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const MINUTE = 60_000;
const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

const TOOL = CalledTool.of({ server: 'linear', tool: 'create_issue' });

type Acted = readonly [ActionKind, number];

const RUN_NAMES = [
  'approvedThenClosed',
  'approvedThenSentBack',
  'onlyApproved',
  'closedReceivedBeforeTheDismissalBeforeIt',
  'sentBackReceivedAfterTheCloseAfterIt',
] as const;

type RunName = (typeof RUN_NAMES)[number];

const RUNS: Readonly<Record<RunName, readonly Acted[]>> = {
  approvedThenClosed: [
    ['approved', 100],
    ['accepted', 90],
  ],
  approvedThenSentBack: [
    ['approved', 100],
    ['sent-back', 90],
  ],
  onlyApproved: [['approved', 100]],
  closedReceivedBeforeTheDismissalBeforeIt: [
    ['accepted', 90],
    ['dismissed', 100],
  ],
  sentBackReceivedAfterTheCloseAfterIt: [
    ['accepted', 80],
    ['sent-back', 85],
  ],
};

let app: INestApplication;
let team: Awaited<ReturnType<typeof createTeam>>;
const runIds = new Map<RunName, RunId>();

const runOf = (name: RunName): RunId => {
  const runId = runIds.get(name);

  if (!runId) {
    throw new Error(`no run ${name}`);
  }

  return runId;
};

interface Insights {
  readonly stations: readonly { readonly tally: unknown }[];
  readonly load: unknown;
  readonly matched: number;
}

const insights = async (
  tab: string,
  query = 'period=7d',
): Promise<Answer<Insights>> =>
  served(app)
    .get(`/api/teams/${team.teamId.value}/insights/${tab}?${query}`)
    .set(TEST_USER_HEADER, team.owner.value);

beforeAll(async () => {
  app = await openApp();
  const db: DrizzleDatabase = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `approvals-${randomUUID().slice(0, 8)}`,
  );
  const records = app.get(DrizzleRunRecordRepository);

  const delivered = async (
    events: readonly DomainEvent[],
    check: () => Promise<unknown>,
  ) => {
    await app.get(EventOutbox).record([...events]);
    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);
      return check();
    }, 60_000);
  };

  for (const name of RUN_NAMES) {
    const acts = RUNS[name];
    const runId = RunId.of(randomUUID());
    const taskId = TaskId.of(randomUUID());
    runIds.set(name, runId);

    await insertRuns(db, {
      ...requestedByTask(taskId.value, { teamId: team.teamId.value }),
      id: runId.value,
      workspaceId: team.workspaceId.value,
      harness: 'dev',
      state: 'completed',
      ...outcomeOf('completed'),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
      createdAt: ago(130),
      queuedAt: ago(130),
      ranIn: RAN_IN,
      startedAt: ago(125),
      firstStartedAt: ago(125),
      queuedMs: 5 * MINUTE,
      runningMs: 5 * MINUTE,
      endedAt: ago(120),
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId: runId.value,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        taskId: taskId.value,
        stationId: team.stationId.value,
        orderedAt: ago(130),
        endedAt: ago(120),
      }),
    );

    const ended: DispatchEndedIntegrationEvent = {
      kind: DISPATCH_ENDED,
      runId: runId.value,
      workspaceId: team.workspaceId.value,
      taskId: taskId.value,
      stationId: team.stationId.value,
      driver: 'line',
      handsOver: true,
      outcome: 'completed',
      failure: null,
      stopped: false,
    };
    await delivered([ended], async () => (await records.of(runId))?.hasEnded);

    for (const [act, minutesAgo] of acts) {
      const before = await records.of(runId);

      await delivered(
        [
          new TaskActedOn(
            taskId,
            team.workspaceId,
            team.stationId,
            act,
            team.owner,
            runId,
            ago(minutesAgo),
            act === 'approved' || act === 'dismissed' ? TOOL : null,
          ),
        ],
        async () => (await records.of(runId))?.version !== before?.version,
      );
    }
  }
}, 180_000);

afterAll(async () => {
  await app.close();
});

describe('a run a person answered a tool approval for (e2e)', () => {
  it('is accepted or sent back by what the person did next, never by the approval', async () => {
    const acceptance = app.get<RunAcceptancePort>(RUN_ACCEPTANCE);
    const accepted = async (name: RunName) =>
      (await acceptance.dispositions([runOf(name).value])).get(
        runOf(name).value,
      ) === 'accepted';

    expect(await accepted('approvedThenClosed')).toBe(true);
    expect(await accepted('closedReceivedBeforeTheDismissalBeforeIt')).toBe(
      true,
    );
    expect(await accepted('approvedThenSentBack')).toBe(false);
    expect(await accepted('onlyApproved')).toBe(false);
    expect(await accepted('sentBackReceivedAfterTheCloseAfterIt')).toBe(false);
  });

  it('gives each run its disposition when the person only answered the approval', async () => {
    const dispositions = await app
      .get<RunAcceptancePort>(RUN_ACCEPTANCE)
      .dispositions([...runIds.values()].map((each) => each.value));

    expect(
      Object.fromEntries(
        [...runIds].map(([name, runId]) => [
          name,
          dispositions.get(runId.value),
        ]),
      ),
    ).toEqual({
      approvedThenClosed: 'accepted',
      approvedThenSentBack: 'sent-back',
      onlyApproved: 'asked',
      closedReceivedBeforeTheDismissalBeforeIt: 'accepted',
      sentBackReceivedAfterTheCloseAfterIt: 'sent-back',
    });
  });

  it('counts on Insights only what people did next as accepting or sending back', async () => {
    const stations = await insights('stations');
    const people = await insights('people');

    expect(stations.status).toBe(200);
    expect(stations.body.stations[0].tally).toMatchObject({
      runs: 5,
      resolutions: { accepted: 2, sentBack: 2 },
    });
    expect(people.status).toBe(200);
    expect(people.body.load).toMatchObject({
      sentBack: 2,
      sentBackRate: 0.4,
      dismissed: 1,
    });
  });

  it('drills down to the runs by what people did next, never by an approval', async () => {
    const total = async (humanAction: string) =>
      (await insights('traces', `range=7d&humanAction=${humanAction}`)).body
        .matched;

    expect(await total('accepted')).toBe(2);
    expect(await total('sent-back')).toBe(2);
    expect(
      (await insights('traces', 'range=7d&humanAction=approved')).status,
    ).toBe(422);
  });
});
