import { randomUUID } from 'node:crypto';

import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { FIRST_PAGE } from '@work/application/dto/page.dto';
import { DrizzleRunJournalReader } from '@work/infrastructure/persistence/drizzle/readers/run-journal.reader';
import { DrizzleRunReader } from '@work/infrastructure/persistence/drizzle/readers/run.reader';
import { DrizzleRunnerTraceReader } from '@work/infrastructure/persistence/drizzle/readers/runner-trace.reader';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns } from './support/ended-runs';
import { silentLogger } from './support/logger';
import { endingFor } from './support/run-ended';
import { runFactsOver, runJournalsOver } from './support/run-facts';
import { aDispatch, aTurn, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';

let database: TestDatabase;
let db: DrizzleDatabase;
let reader: DrizzleRunReader;
let traces: DrizzleRunnerTraceReader;

beforeAll(async () => {
  database = await openDatabase('run_notes_reader');
  db = database.db;
  const facts = runFactsOver(db);
  reader = new DrizzleRunReader(
    db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    facts,
    facts,
  );
  traces = new DrizzleRunnerTraceReader(
    db,
    reader,
    new DrizzleRunJournalReader(db, runJournalsOver(db), silentLogger),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

type RunState = (typeof schema.run.$inferInsert)['state'];

const taskOnLine = async (...names: string[]) => {
  const lineId = randomUUID();
  const stations = names.map(() => randomUUID());
  const taskId = randomUUID();

  await db.insert(schema.line).values({
    id: lineId,
    key: `delivery-${lineId}`,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    name: 'Delivery',
  });
  await insertStations(
    db,
    names.map((name, position) => ({
      id: stations[position],
      key: `station-${position}`,
      workspaceId: 'ws_1',
      lineId,
      name,
      position,
    })),
  );
  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: 'ws_1',
    stationId: stations[stations.length - 1],
    title: 'Fix the queue',
  });

  let position = 0;
  const note = (
    at: { stationId: string; station: string },
    runId: string | null,
    body: string,
    kind: 'message' | 'asked' | 'answered' | 'passed' = 'message',
    from: { voice: 'world'; source: 'slack' } | null = null,
  ) =>
    db.insert(schema.taskNote).values({
      taskId,
      position: position++,
      station: at.station,
      stationId: at.stationId,
      body,
      at: new Date('2026-10-20T09:00:00.000Z'),
      voice: nonEmpty(runId) ? 'station' : 'person',
      authorId: nonEmpty(runId) ? null : 'user_1',
      runId,
      kind,
      ...from,
    });

  const run = async (
    stationId: string,
    state: RunState,
    createdAt: string,
    stopRequestedAt: Date | null = null,
  ) => {
    const id = randomUUID();
    await insertRuns(db, {
      id,
      workspaceId: 'ws_1',
      harness: 'dev',
      ...requestedByTask(taskId, { teamId: 'team_1' }),
      state,
      ...endingFor(state),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the queue.',
        handover: { options: ['done'], noteLimit: 0 },
        resume: {},
      },
      createdAt: new Date(createdAt),
      stopRequestedAt,
      ...(state === 'suspended' ? aTurn() : {}),
      ...(state === 'claimed'
        ? {
            claimedBy: 'runner_1',
            leaseExpiresAt: new Date(Date.now() + 60_000),
          }
        : {}),
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId: id,
        taskId,
        stationId,
        teamId: 'team_1',
        orderedAt: new Date(createdAt),
      }),
    );
    return id;
  };

  return { taskId, stations, note, run };
};

const taskAtImplementation = async () => {
  const { stations, ...rest } = await taskOnLine('Triage', 'Implementation');
  const [triage, implementation] = stations;

  return { ...rest, triage, implementation };
};

const bodiesOf = async (runId: string) =>
  (await reader.notesFor(RunId.of(runId)))?.found.notes.map(
    (each) => each.body,
  );

const current = (taskId: string, runId: string) =>
  db
    .update(schema.task)
    .set({ currentRunId: runId })
    .where(eq(schema.task.id, taskId));

describe('the notes of a run', () => {
  it('shows the whole thread at the station of the run, from every run there', async () => {
    const { triage, implementation, note, run } = await taskAtImplementation();
    const triaged = await run(triage, 'completed', '2026-10-20T08:00:00.000Z');
    const first = await run(
      implementation,
      'failed',
      '2026-10-20T09:00:00.000Z',
    );
    const second = await run(
      implementation,
      'failed',
      '2026-10-20T10:00:00.000Z',
    );
    const atTriage = { stationId: triage, station: 'Triage' };
    const atImplementation = {
      stationId: implementation,
      station: 'Implementation',
    };
    await note(atTriage, triaged, 'triaged');
    await note(atImplementation, first, 'it failed');
    await note(atImplementation, null, 'try again');
    await note(atImplementation, second, 'it failed again');

    const found = (await reader.notesFor(RunId.of(first)))?.found;

    expect(found?.notes.map((each) => each.body)).toEqual([
      'it failed',
      'try again',
      'it failed again',
    ]);
  });

  it('folds the notes of the other stations into their visits', async () => {
    const { taskId, triage, implementation, note, run } =
      await taskAtImplementation();
    const triaged = await run(triage, 'completed', '2026-10-20T08:00:00.000Z');
    const working = await run(
      implementation,
      'completed',
      '2026-10-20T09:00:00.000Z',
    );
    const atTriage = { stationId: triage, station: 'Triage' };
    await note(atTriage, triaged, 'Which queue?', 'asked');
    await note(atTriage, null, 'The billing queue.', 'answered');
    await note(atTriage, null, 'Only the EU part.', 'answered', {
      voice: 'world',
      source: 'slack',
    });
    await note(atTriage, triaged, 'Drain the billing queue.', 'passed');
    await note(
      { stationId: implementation, station: 'Implementation' },
      working,
      'Drained it.',
    );

    const found = (await reader.notesFor(RunId.of(working)))?.found;

    expect(found?.notes.map((each) => each.body)).toEqual(['Drained it.']);
    const [visit, ...others] = found?.folded ?? [];

    expect(others).toEqual([]);
    expect(visit.first.body).toBe('Which queue?');
    expect(visit.to).toBe(3);
    expect(visit.closing?.body).toBe('Drain the billing queue.');
    expect(visit.answers.map((each) => each.body)).toEqual([
      'The billing queue.',
      'Only the EU part.',
    ]);
    expect(visit.passedBack).toBe(false);
    expect(
      (await reader.taskNotesBetween(TaskId.of(taskId), 0, 3))?.found.map(
        (each) => each.body,
      ),
    ).toEqual([
      'Which queue?',
      'The billing queue.',
      'Only the EU part.',
      'Drain the billing queue.',
    ]);
  });

  it('names the person who moved the task, and where to, on the note of the move', async () => {
    const { taskId, triage, implementation } = await taskAtImplementation();
    await db.insert(schema.taskNote).values({
      taskId,
      position: 0,
      station: 'Implementation',
      stationId: implementation,
      body: 'Moved to Triage.',
      at: new Date('2026-10-20T09:00:00.000Z'),
      voice: 'station',
      kind: 'passed',
      move: { to: triage, by: 'person', who: 'user_1', why: null },
    });

    const facts = runFactsOver(db);
    const naming = new DrizzleRunReader(
      db,
      partial<PersonReaderPort>({
        findMany: async () =>
          new Map([
            [
              'user_1',
              { id: UserId.of('user_1'), name: 'Leon Liang', image: null },
            ],
          ]),
      }),
      facts,
      facts,
    );

    const notes = await naming.taskNotesBetween(TaskId.of(taskId), 0, 0);

    expect(notes?.found.map((each) => each.move)).toEqual([
      {
        station: 'Triage',
        by: 'person',
        person: { id: 'user_1', name: 'Leon Liang', image: null },
        why: null,
      },
    ]);
  });

  it('names the newest run of the task at the station', async () => {
    const { taskId, implementation, run } = await taskAtImplementation();
    const first = await run(
      implementation,
      'failed',
      '2026-10-20T09:00:00.000Z',
    );
    const second = await run(
      implementation,
      'claimed',
      '2026-10-20T10:00:00.000Z',
      new Date('2026-10-20T10:05:00.000Z'),
    );
    await current(taskId, second);

    const found = (await reader.notesFor(RunId.of(first)))?.found;

    expect(found?.latestRun).toEqual({
      id: second,
      state: 'claimed',
      progress: 'stopping',
      audience: {
        teamId: TeamId.of('team_1'),
        taskStationId: implementation,
        waits: false,
        task: { running: true, finished: false, hold: null, pending: null },
        to: { toRun: true, currentRun: true, atTaskStation: true },
        run: {
          stationId: StationId.of(implementation),
          taskId: TaskId.of(taskId),
        },
      },
    });
    expect(found?.progress).toBe('stopping');
  });

  it('names whom the newest run waits on while its question is open', async () => {
    const { taskId, implementation, note, run } = await taskAtImplementation();
    const asking = await run(
      implementation,
      'suspended',
      '2026-10-20T09:00:00.000Z',
    );
    await note(
      { stationId: implementation, station: 'Implementation' },
      asking,
      'Which queue?',
      'asked',
    );
    await current(taskId, asking);

    const found = (await reader.notesFor(RunId.of(asking)))?.found;

    expect(found?.latestRun.audience).toEqual({
      teamId: TeamId.of('team_1'),
      taskStationId: implementation,
      waits: true,
      task: {
        running: true,
        finished: false,
        hold: null,
        pending: {
          assignee: null,
          ask: { approval: null, connectionAsk: null },
        },
      },
      to: { toRun: true, currentRun: true, atTaskStation: true },
      run: {
        stationId: StationId.of(implementation),
        taskId: TaskId.of(taskId),
      },
    });
  });

  it('no longer calls a run stopping once it has ended', async () => {
    const { implementation, run } = await taskAtImplementation();
    const stopped = await run(
      implementation,
      'cancelled',
      '2026-10-20T09:00:00.000Z',
      new Date('2026-10-20T09:05:00.000Z'),
    );

    const found = (await reader.notesFor(RunId.of(stopped)))?.found;

    expect(found?.latestRun.progress).toBeNull();
  });

  it('does not work at the station once the task runs at another one', async () => {
    const { taskId, triage, implementation, run } =
      await taskAtImplementation();
    const here = await run(
      implementation,
      'completed',
      '2026-10-20T09:00:00.000Z',
    );
    const there = await run(triage, 'claimed', '2026-10-20T10:00:00.000Z');
    await current(taskId, there);

    const found = (await reader.notesFor(RunId.of(here)))?.found;

    expect(found?.latestRun).toEqual({
      id: here,
      state: 'completed',
      progress: null,
      audience: {
        teamId: TeamId.of('team_1'),
        taskStationId: implementation,
        waits: false,
        task: { running: true, finished: false, hold: null, pending: null },
        to: { toRun: true, currentRun: false, atTaskStation: true },
        run: {
          stationId: StationId.of(implementation),
          taskId: TaskId.of(taskId),
        },
      },
    });
    expect(found?.progress).toBeNull();
  });

  it('keeps the notes written before the station was renamed', async () => {
    const { implementation, note, run } = await taskAtImplementation();
    await note(
      { stationId: implementation, station: 'Implementation' },
      null,
      'typed before the rename',
    );
    await db
      .update(schema.station)
      .set({ name: 'Build' })
      .where(eq(schema.station.id, implementation));
    const built = await run(
      implementation,
      'completed',
      '2026-10-20T09:00:00.000Z',
    );
    await note(
      { stationId: implementation, station: 'Build' },
      built,
      'ran after the rename',
    );

    expect(await bodiesOf(built)).toEqual([
      'typed before the rename',
      'ran after the rename',
    ]);
  });

  it('places a note at its station after the station is renamed', async () => {
    const { implementation, note, run } = await taskAtImplementation();
    const built = await run(
      implementation,
      'completed',
      '2026-10-20T09:00:00.000Z',
    );
    await db
      .update(schema.station)
      .set({ name: 'Build' })
      .where(eq(schema.station.id, implementation));
    await note(
      { stationId: implementation, station: 'Implementation' },
      built,
      'ran before the rename',
    );

    const [shown] = (await reader.notesFor(RunId.of(built)))?.found.notes ?? [];

    expect(shown).toMatchObject({
      station: 'Implementation',
      stationPosition: 1,
    });
  });

  it('keeps apart two stations with the same name', async () => {
    const {
      stations: [first, second],
      note,
      run,
    } = await taskOnLine('Review', 'Review');
    const firstRun = await run(first, 'completed', '2026-10-20T09:00:00.000Z');
    await note(
      { stationId: first, station: 'Review' },
      null,
      'typed at the first review',
    );
    await note(
      { stationId: first, station: 'Review' },
      firstRun,
      'ran at the first review',
    );
    const secondRun = await run(
      second,
      'completed',
      '2026-10-20T10:00:00.000Z',
    );
    await note(
      { stationId: second, station: 'Review' },
      null,
      'typed at the second review',
    );
    await note(
      { stationId: second, station: 'Review' },
      secondRun,
      'ran at the second review',
    );

    expect(await bodiesOf(firstRun)).toEqual([
      'typed at the first review',
      'ran at the first review',
    ]);
    expect(await bodiesOf(secondRun)).toEqual([
      'typed at the second review',
      'ran at the second review',
    ]);
  });
});

describe('the progress of a run once a person answered it', () => {
  const listed = async (taskId: string, runId: string) => {
    const [forTask, forTeam, traced] = await Promise.all([
      reader.listForTask(TaskId.of(taskId)).then((runs) => runs?.found ?? []),
      reader
        .listForTeam(TeamId.of('team_1'), FIRST_PAGE, null)
        .then((page) => page.items),
      traces.runsForTask(TaskId.of(taskId)),
    ]);

    return [forTask, forTeam, traced].map(
      (runs) => runs.find((each) => each.id === runId)?.progress,
    );
  };

  const paused = async (state: RunState, answered: boolean) => {
    const { taskId, implementation, note, run } = await taskAtImplementation();
    const at = { stationId: implementation, station: 'Implementation' };
    const older = await run(
      implementation,
      'suspended',
      '2026-10-20T08:00:00.000Z',
    );
    const runId = await run(implementation, state, '2026-10-20T09:00:00.000Z');
    await current(taskId, runId);
    await note(at, runId, 'Which queue?', 'asked');
    if (answered) {
      await note(at, null, 'The retry queue.', 'answered');
    }

    return { taskId, runId, older };
  };

  it('takes up the current run in every run list once the answer is in', async () => {
    const { taskId, runId, older } = await paused('suspended', true);

    expect(await listed(taskId, runId)).toEqual(['queued', 'queued', 'queued']);
    expect(await listed(taskId, older)).toEqual([null, null, null]);
  });

  it('takes up no run while the person still owes the answer', async () => {
    const { taskId, runId } = await paused('suspended', false);

    expect(await listed(taskId, runId)).toEqual([null, null, null]);
  });

  const awaitedIn = async (taskId: string, runId: string) => {
    const [forTask, forTeam] = await Promise.all([
      reader.listForTask(TaskId.of(taskId)).then((runs) => runs?.found ?? []),
      reader
        .listForTeam(TeamId.of('team_1'), FIRST_PAGE, null)
        .then((page) => page.items),
    ]);

    return [forTask, forTeam].map((runs) => {
      const audience = runs.find((each) => each.id === runId)?.audience;

      return (
        audience && {
          waits: audience.waits,
          pending: audience.task.pending,
          to: audience.to,
        }
      );
    });
  };

  it('says in every run list that the current run waits on a person and an older suspended run does not, and names the open question of the task for both', async () => {
    const { taskId, runId, older } = await paused('suspended', false);
    const pending = {
      assignee: null,
      ask: { approval: null, connectionAsk: null },
    };
    const current = {
      waits: true,
      pending,
      to: { toRun: true, currentRun: true, atTaskStation: true },
    };
    const before = {
      waits: false,
      pending,
      to: { toRun: true, currentRun: false, atTaskStation: true },
    };

    expect(await awaitedIn(taskId, runId)).toEqual([current, current]);
    expect(await awaitedIn(taskId, older)).toEqual([before, before]);
  });

  it('carries the open hold of the task in every run list, and whether an agent chat holds it', async () => {
    const { taskId, runId } = await paused('suspended', false);
    const found = firstOf(
      await db
        .select({ stationId: schema.task.stationId })
        .from(schema.task)
        .where(eq(schema.task.id, taskId)),
    );
    await db.insert(schema.taskHold).values({
      id: randomUUID(),
      workspaceId: 'ws_1',
      taskId,
      stationId: found?.stationId ?? '',
      heldBy: 'user_1',
      verdict: 'not-right',
      startedAt: new Date('2026-10-20T09:30:00.000Z'),
    });

    const holdIn = async () => {
      const [forTask, forTeam] = await Promise.all([
        reader.listForTask(TaskId.of(taskId)).then((runs) => runs?.found ?? []),
        reader
          .listForTeam(TeamId.of('team_1'), FIRST_PAGE, null)
          .then((page) => page.items),
      ]);

      return [
        ...[forTask, forTeam].map(
          (runs) => runs.find((each) => each.id === runId)?.audience.task.hold,
        ),
        (await reader.notesFor(RunId.of(runId)))?.found.latestRun.audience.task
          .hold,
      ];
    };

    expect(await holdIn()).toEqual([
      { chat: null },
      { chat: null },
      { chat: null },
    ]);

    await db
      .update(schema.taskHold)
      .set({ endedAt: new Date('2026-10-20T09:40:00.000Z'), end: 'continue' })
      .where(eq(schema.taskHold.taskId, taskId));

    expect(await holdIn()).toEqual([null, null, null]);
  });

  it('names nobody once the answer is in', async () => {
    const { taskId, runId } = await paused('suspended', true);

    const answered = {
      waits: false,
      pending: null,
      to: { toRun: true, currentRun: true, atTaskStation: true },
    };

    expect(await awaitedIn(taskId, runId)).toEqual([answered, answered]);
  });

  it('says in the run notes that an answered run is queued again', async () => {
    const suspended = await paused('suspended', true);

    expect(
      (await reader.notesFor(RunId.of(suspended.runId)))?.found.progress,
    ).toBe('queued');
  });
});
