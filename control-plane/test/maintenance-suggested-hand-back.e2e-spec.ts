import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { TASK_TURN_AWAITED } from '@shared-kernel/application/integration-events/task-turn-awaited.integration-event';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNotNull, ne, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;
const HOST = `host-hand-back-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'b'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();

const CONFIG_NOTE =
  'No code change. Cause is the Implementation station prompt: line 20 tells the agent to run `npm test` three times in a row.';

const STATION = {
  id: StationId.of(randomUUID()),
  name: 'Implementation',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

let maintained: MaintainedLine | null = null;

const lines: LinesPort = {
  line: async (lineId) =>
    maintained?.id.equals(lineId) === true ? maintained : null,
  all: async () => (maintained ? [maintained] : []),
  countOfTeam: async () => 1,
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let patterns: PatternRepository;

const http = () => served(app);

const claimed = async (runId: string): Promise<string> => {
  await db
    .update(schema.sandbox)
    .set({ state: 'gone', goneAt: new Date() })
    .where(ne(schema.sandbox.state, 'gone'));
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'build-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 4,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'dev', models: [] }],
        },
      ],
    })
    .expect(200);

  const assignment = bodyOf<{ token: string; work: { run: { id: string } } }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE })
      .expect(200),
  );

  expect(assignment.work.run.id).toBe(runId);

  return assignment.token;
};

// A maintenance task at Build with a queued run.
const aTask = async (): Promise<{ taskId: string; runId: string }> => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `fix/maintenance-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: 'Stop running npm test three times',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    currentRunId: runId,
  });
  await db.insert(schema.run).values({
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    state: 'queued',
    placement: [['linux']],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the pattern.',
      handover: { options: ['review', 'done'], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId,
      stationId: BUILD,
    }),
  );

  return { taskId, runId };
};

// A pattern of the Implementation station filed to the task.
const filedTo = async (taskId: string): Promise<PatternId> => {
  const now = new Date();
  const key = randomUUID();
  const pattern = Pattern.ofFinding({
    id: PatternId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: LineId.of(DELIVERY),
    now,
    surfaces: true,
    finding: UsageFinding.of({
      detector: 'failing-tool-call',
      stationId: STATION.id,
      subject: JSON.stringify(['bash', null, `npm test ${key}`]),
      proposal: 'Fix what makes bash fail in the runs',
      summary: `Implementation runs fail bash on 3 tasks in 14 days (${key})`,
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: 3,
      tasks: 3,
      from: new Date(now.getTime() - 30 * HOUR_MS),
      to: new Date(now.getTime() - HOUR_MS),
      agentFingerprint: null,
      facts: [{ label: 'Tool', value: 'bash' }],
      examples: [
        {
          runId: RunId.of(`run_${key}`),
          taskId: TaskId.of(`task_${key}`),
          beganAt: new Date(now.getTime() - HOUR_MS),
          note: 'Failed, then 2 more steps',
          output: null,
          steps: [],
        },
      ],
      namedTasks: [],
    }),
  }).filed({ kind: 'task', taskId: TaskId.of(taskId) }, now);

  await patterns.add(pattern);

  return pattern.id;
};

const aFiledTask = async (): Promise<{
  taskId: string;
  runId: string;
  patternId: PatternId;
}> => {
  const task = await aTask();

  return { ...task, patternId: await filedTo(task.taskId) };
};

// What `spotlight handover --next review --suggest <word> --note <note>` reports when the run ends.
const handedOver = async (runId: string, suggest: string, note: string) => {
  const token = await claimed(runId);

  await http()
    .post(`/api/runs/${runId}/completion`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      exitCode: 0,
      outcome: 'ended',
      sessionId: 'session_1',
      handover: { next: 'review', note, suggest },
    })
    .expect(204);
};

// The backfill migration, for a task that waited with a suggestion before this release.
const BACKFILL = readFileSync(
  join(
    __dirname,
    '../drizzle/20261204184219_dop_37_backfill_awaited_turn_suggestion.sql',
  ),
  'utf8',
);

// Once maintenance heard that the task waits for the person, as it had before this release.
const turnAwaitedHeard = (taskId: string) =>
  eventually(async () => {
    const heard = await db
      .select({ eventId: schema.eventDelivery.eventId })
      .from(schema.eventDelivery)
      .innerJoin(
        schema.eventOutbox,
        eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
      )
      .where(
        and(
          eq(schema.eventOutbox.kind, TASK_TURN_AWAITED),
          sql`${schema.eventOutbox.payload} ->> 'taskId' = ${taskId}`,
          eq(
            schema.eventDelivery.subscriber,
            'maintenance.free-slot-of-task-put-to-a-person',
          ),
          isNotNull(schema.eventDelivery.deliveredAt),
        ),
      );

    return heard.length > 0;
  });

const awaitedTurnOf = async (taskId: string) =>
  (
    await db
      .select({ attempt: schema.task.awaitedTurnAttempt })
      .from(schema.task)
      .where(eq(schema.task.id, taskId))
  )[0]?.attempt ?? null;

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(LINES).useValue(lines),
  );
  db = app.get(DRIZZLE);
  patterns = app.get<PatternRepository>(PATTERNS);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `hand-back-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'maintenance',
    name: 'Maintenance',
  });
  await insertStations(db, [
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    {
      id: BUILD,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'build',
      name: 'Build',
      position: 1,
      kind: 'work',
      harness: 'dev',
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 2,
      kind: 'completed',
    },
  ]);
  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);

  maintained = {
    id: LineId.of(DELIVERY),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Maintenance',
    repositories: ['acme/api'],
    enabled: true,
    files: true,
    searches: true,
    maxOpen: 10,
    searchMaxOpen: 10,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station: STATION,
    stations: [STATION],
    source: null,
  };
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a maintenance task whose agent hands it to a person with a suggestion (DOP-37)', () => {
  it('takes the pattern to a station search once the task waits for the person, when the cause is in the station config', async () => {
    const { taskId, runId, patternId } = await aFiledTask();

    await handedOver(runId, 'elsewhere', CONFIG_NOTE);

    const searched = await eventually(async () => {
      const pattern = await patterns.find(patternId);

      return pattern?.searchRefusal !== null || pattern.route?.kind === 'search'
        ? pattern
        : null;
    });

    expect(searched).toMatchObject({
      type: 'station',
      handBack: { taskId: TaskId.of(taskId), reason: CONFIG_NOTE },
    });
    expect(await awaitedTurnOf(taskId)).toBe(1);
  }, 60_000);

  it('watches the pattern as fixed once the task waits for the person, and applies it once', async () => {
    const { taskId, runId, patternId } = await aFiledTask();

    await handedOver(
      runId,
      'done',
      'Fixed in the station check config already.',
    );

    await eventually(
      async () => (await patterns.find(patternId))?.state === 'fixing',
    );
    const fixingSince = (await patterns.find(patternId))?.fixingSince;

    await app.get(FollowThrough).turnAwaited(TaskId.of(taskId));

    expect(await patterns.find(patternId)).toMatchObject({
      state: 'fixing',
      holdsSlot: false,
      fixingSince,
    });
    expect(await awaitedTurnOf(taskId)).toBe(1);
  }, 60_000);

  it('catches up on a task that waited with a suggestion before this release, from the run’s report', async () => {
    const { taskId, runId } = await aTask();

    await handedOver(runId, 'elsewhere', CONFIG_NOTE);
    await turnAwaitedHeard(taskId);

    const patternId = await filedTo(taskId);
    await db
      .update(schema.task)
      .set({ awaitedTurnSuggestion: null, awaitedTurnSuggestionNote: null })
      .where(eq(schema.task.id, taskId));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect((await patterns.find(patternId))?.state).toBe('filed');

    await db.execute(sql.raw(BACKFILL));

    await app.get(FollowThrough).turnAwaited(TaskId.of(taskId));

    expect(await patterns.find(patternId)).toMatchObject({
      state: 'surfaced',
      type: 'station',
      handBack: { taskId: TaskId.of(taskId), reason: CONFIG_NOTE },
    });
  }, 60_000);
});
