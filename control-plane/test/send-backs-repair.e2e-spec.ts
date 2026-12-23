import { randomUUID } from 'node:crypto';

import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { TaskActions } from '@insights/domain/aggregates/task-actions.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import { RunLocation } from '@insights/domain/value-objects/run-location.vo';
import { TaskAction } from '@insights/domain/value-objects/task-action.vo';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import { DrizzleTaskActionsRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-actions.repository';
import { endOf } from '@insights/runs.fake-spec';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  TASK_LINE_RUNS,
  type TaskLineRunsPort,
} from '@work/application/ports/task-line-runs.port';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertedTaskWithoutEvents } from './support/tasks';
import { type CreatedTeam, createTeam } from './support/team';

const ADMIN_TOKEN = `admin.${randomUUID()}`;
const at = (hour: number) => new Date(Date.UTC(2026, 8, 30, hour));

interface Repaired {
  readonly read: number;
  readonly corrected: readonly object[];
  readonly unclear: readonly object[];
  readonly next: string | null;
}

interface Ran {
  readonly name: string;
  readonly ended: number;
  readonly note?: boolean;
  readonly cancelled?: boolean;
  readonly countsSendBackOf?: number;
}

describe('repairing send-backs (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: CreatedTeam;
  let records: DrizzleRunRecordRepository;
  let taskActions: DrizzleTaskActionsRepository;

  beforeAll(async () => {
    app = await openApp(undefined, {
      env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN },
    });
    db = app.get<DrizzleDatabase>(DRIZZLE);
    records = app.get(DrizzleRunRecordRepository, { strict: false });
    taskActions = app.get(DrizzleTaskActionsRepository, { strict: false });
    team = await createTeam(
      db,
      new DrizzleTaskRepository(new DrizzleContext(db), {
        dispatch: async () => {},
      }),
      `repair-${randomUUID()}`,
    );
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  // A task whose runs ended, and that its owner sent back at the hours by message, or by a move.
  const sentBack = async (
    runs: readonly Ran[],
    hours: readonly number[],
    moved = false,
  ) => {
    const id = await insertedTaskWithoutEvents(db, team);
    const taskId = TaskId.of(id);
    const runId = (name: string) => `${id}:${name}`;
    const action = (hour: number) =>
      PersonAction.of('sent-back', at(hour), team.owner);
    const common = { taskId: id, stationId: team.stationId.value };
    const notes = [
      ...runs
        .filter((each) => each.note === true)
        .map((each) => ({
          at: at(each.ended),
          voice: 'station' as const,
          runId: runId(each.name),
          kind: 'passed' as const,
        })),
      ...hours.map((hour) => ({
        at: at(hour),
        voice: 'person' as const,
        authorId: team.owner.value,
        kind: 'message' as const,
        move: moved
          ? {
              to: team.stationId.value,
              by: 'person' as const,
              who: team.owner.value,
              why: null,
            }
          : null,
      })),
    ];

    await db.insert(schema.taskNote).values(
      notes.map((each, position) => ({
        ...common,
        ...each,
        position,
        body: 'Look again.',
      })),
    );
    await db.insert(schema.dispatch).values(
      runs.map((each) =>
        aDispatch({
          ...common,
          runId: runId(each.name),
          workspaceId: team.workspaceId.value,
          teamId: team.teamId.value,
          orderedAt: at(each.ended - 1),
          endedAt: at(each.ended),
          outcome: each.cancelled === true ? 'cancelled' : 'completed',
        }),
      ),
    );

    for (const each of runs) {
      const end = endOf({
        endedAt: at(each.ended),
        ending: each.cancelled === true ? 'cancelled' : 'completed',
      });
      const ended = RunRecord.empty(
        RunId.of(runId(each.name)),
        team.workspaceId,
      ).recordEnd(
        RunEnd.of({
          ...end,
          queuedMs: 0,
          runningMs: 0,
          fingerprint: end.fingerprint,
          agentFingerprint: end.agentFingerprint,
          location: RunLocation.of({
            teamId: team.teamId,
            lineId: team.line.id,
            stationId: team.stationId,
            taskId,
          }),
        }),
      );

      await records.add(
        each.countsSendBackOf === undefined
          ? ended
          : ended.recordAction(action(each.countsSendBackOf)),
      );
    }

    await taskActions.add(
      hours.reduce(
        (all, hour) =>
          all.recordAction(
            TaskAction.of({
              kind: 'sent-back',
              by: team.owner,
              stationId: team.stationId,
              at: at(hour),
            }),
          ),
        TaskActions.empty(taskId, team.workspaceId),
      ),
    );

    return { id, runId };
  };

  const repair = async (body: object = {}) => {
    const answer = await served(app)
      .post('/api/admin/send-backs/repair')
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send(body)
      .expect(200);

    return bodyOf<Repaired>(answer);
  };

  const countedAt = async (runId: string) => {
    const facts = await db
      .select({ at: schema.runFact.decidingActionAt })
      .from(schema.runFact)
      .where(eq(schema.runFact.runId, runId));

    return firstOf(facts)?.at?.getUTCHours() ?? null;
  };

  it('counts lost and misplaced send-backs for their run, telling first, and leaves unclear ones until asked', async () => {
    const misplaced = await sentBack(
      [
        { name: 'finished', ended: 9, note: true, countsSendBackOf: 12 },
        { name: 'silent', ended: 11 },
        { name: 'cancelled', ended: 11.5, cancelled: true },
      ],
      [12],
    );
    const lost = await sentBack([{ name: 'silent', ended: 11 }], [12]);
    const unclear = await sentBack(
      [
        { name: 'first', ended: 9, note: true, countsSendBackOf: 12 },
        { name: 'second', ended: 11, note: true },
      ],
      [12],
    );
    const moved = await sentBack(
      [
        { name: 'first', ended: 9, note: true, countsSendBackOf: 12 },
        { name: 'second', ended: 11 },
      ],
      [12],
      true,
    );
    const right = await sentBack(
      [{ name: 'only', ended: 9, note: true, countsSendBackOf: 12 }],
      [12],
    );
    const told = {
      corrected: expect.arrayContaining([
        {
          taskId: misplaced.id,
          at: at(12).toISOString(),
          from: [misplaced.runId('finished')],
          to: misplaced.runId('silent'),
        },
        {
          taskId: lost.id,
          at: at(12).toISOString(),
          from: [],
          to: lost.runId('silent'),
        },
      ]) as unknown,
      unclear: [
        {
          taskId: unclear.id,
          at: at(12).toISOString(),
          from: [unclear.runId('first')],
          to: unclear.runId('second'),
        },
      ],
    };

    const dry = await repair();
    expect(dry).toMatchObject({ read: 5, next: null, ...told });
    expect(dry.corrected).toHaveLength(2);
    expect(await countedAt(misplaced.runId('finished'))).toBe(12);

    expect(await repair({ save: 'clear' })).toMatchObject(told);
    expect(await countedAt(misplaced.runId('finished'))).toBeNull();
    expect(await countedAt(misplaced.runId('silent'))).toBe(12);
    expect(await countedAt(lost.runId('silent'))).toBe(12);
    expect(await countedAt(unclear.runId('first'))).toBe(12);
    expect(await countedAt(moved.runId('first'))).toBe(12);
    expect(await countedAt(right.runId('only'))).toBe(12);

    expect(await repair({ save: 'all' })).toMatchObject({
      corrected: [],
      unclear: told.unclear,
    });
    expect(await countedAt(unclear.runId('first'))).toBeNull();
    expect(await countedAt(unclear.runId('second'))).toBe(12);
    expect(await repair()).toMatchObject({ corrected: [], unclear: [] });
  });

  it('reads the tasks a page at a time', async () => {
    const first = await repair({ limit: 2 });
    const second = await repair({ limit: 2, after: first.next });

    expect(first.read).toBe(2);
    expect(first.next).not.toBeNull();
    expect(second.read).toBe(2);
    expect(second.next).not.toBe(first.next);
  });

  it('refuses a save it does not know', async () => {
    await served(app)
      .post('/api/admin/send-backs/repair')
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({ save: 'yes' })
      .expect(400);
  });

  it('knows a run ended from Runs before Work has heard of the end', async () => {
    const id = await insertedTaskWithoutEvents(db, team);
    const runId = randomUUID();

    await insertRuns(db, {
      ...requestedByTask(id, { teamId: team.teamId.value }),
      id: runId,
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
      createdAt: at(8),
      queuedAt: at(8),
      ranIn: RAN_IN,
      startedAt: at(9),
      firstStartedAt: at(9),
      queuedMs: 60 * 60_000,
      runningMs: 60 * 60_000,
      endedAt: at(10),
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        taskId: id,
        stationId: team.stationId.value,
        orderedAt: at(8),
      }),
    );

    expect(
      await app
        .get<TaskLineRunsPort>(TASK_LINE_RUNS, { strict: false })
        .endedAt(TaskId.of(id), team.stationId),
    ).toEqual([
      {
        runId: RunId.of(runId),
        endedAt: at(10),
        cancelled: false,
        failure: null,
      },
    ]);
  });
});
