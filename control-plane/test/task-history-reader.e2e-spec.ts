import { randomUUID } from 'node:crypto';

import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  PeoplePort,
  TeamViewer,
} from '@maintenance/application/ports/people.port';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import {
  conflictOnlyRunsOf,
  movedOnForConflictAfterDoneOf,
} from '@maintenance/domain/services/conflict-only';
import { Work } from '@maintenance/infrastructure/acl/work.adapter';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { calibrationOriginalsOf } from '@replays/domain/services/replay-calibration';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { FiledTasksPort } from '@work/application/ports/filed-tasks.port';
import type { TaskRunOutputsPort } from '@work/application/ports/task-run-outputs.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';
import { DrizzleTaskHistory } from '@work/infrastructure/persistence/drizzle/readers/task-history.reader';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns } from './support/ended-runs';
import { silentLogger } from './support/logger';
import { endingFor } from './support/run-ended';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';

let database: TestDatabase;
let db: DrizzleDatabase;
let history: DrizzleTaskHistory;
let work: Work;

beforeAll(async () => {
  database = await openDatabase('task_history_reader');
  db = database.db;
  history = new DrizzleTaskHistory(new DrizzleContext(db));
  work = new Work(
    history,
    partial<WorkTaskLookupPort>({}),
    partial<FiledTasksPort>({}),
    partial<TaskRunOutputsPort>({}),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const at = (minute: number): Date =>
  new Date(`2026-11-20T10:${String(minute).padStart(2, '0')}:00.000Z`);

type NoteRow = typeof schema.taskNote.$inferInsert;

const taskOnLine = async () => {
  const lineId = randomUUID();
  const implementation = randomUUID();
  const review = randomUUID();
  const taskId = randomUUID();

  await db.insert(schema.line).values({
    id: lineId,
    key: `delivery-${lineId}`,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    name: 'Delivery',
  });
  await insertStations(db, [
    {
      id: implementation,
      key: 'implementation',
      workspaceId: 'ws_1',
      lineId,
      name: 'Implementation',
      position: 0,
    },
    {
      id: review,
      key: 'code-review',
      workspaceId: 'ws_1',
      lineId,
      name: 'Code Review',
      position: 1,
    },
  ]);
  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: 'ws_1',
    stationId: implementation,
    title: 'cli: channels list|add|remove',
  });

  const run = async (stationId: string, orderedAt: Date): Promise<string> => {
    const id = randomUUID();
    await insertRuns(db, {
      id,
      workspaceId: 'ws_1',
      harness: 'dev',
      ...requestedByTask(taskId, { teamId: 'team_1' }),
      state: 'completed',
      ...endingFor('completed'),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'Add the channels commands.',
        handover: { options: ['done'], noteLimit: 0 },
        resume: {},
      },
      createdAt: orderedAt,
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId: id,
        taskId,
        stationId,
        teamId: 'team_1',
        orderedAt,
      }),
    );
    return id;
  };

  let position = 0;
  const note = (
    row: Omit<NoteRow, 'taskId' | 'position' | 'station'>,
  ): Promise<unknown> =>
    db.insert(schema.taskNote).values({
      taskId,
      position: position++,
      station: row.stationId === review ? 'Code Review' : 'Implementation',
      ...row,
    });

  return { lineId, taskId, implementation, review, run, note };
};

// The sequence on tidepool's PR #157: a review that passes the work on, a failed check that moves the task back, a person's pull request comment, and a run that relays it back to Implementation.
const relayedTask = async () => {
  const { lineId, taskId, implementation, review, run, note } =
    await taskOnLine();
  const built = await run(implementation, at(1));
  await note({
    stationId: implementation,
    body: 'Added the channels commands.',
    at: at(3),
    voice: 'station',
    runId: built,
    kind: 'passed',
  });
  const reviewed = await run(review, at(4));
  await note({
    stationId: review,
    body: 'Sound; found nothing.',
    at: at(6),
    voice: 'station',
    runId: reviewed,
    kind: 'passed',
  });
  await note({
    stationId: review,
    body: 'Moved to Implementation. Failed: infra-gate.',
    at: at(7),
    voice: 'world',
    source: 'github',
    kind: 'passed',
  });
  const asking = await run(implementation, at(8));
  await note({
    stationId: implementation,
    body: 'The CI failure is outside this change. Re-run the checks.',
    at: at(9),
    voice: 'station',
    runId: asking,
    kind: 'asked',
  });
  await note({
    stationId: implementation,
    body: 'Moved to Code Review. The pull request was commented on.',
    at: at(12),
    voice: 'world',
    source: 'github',
    kind: 'passed',
  });
  await note({
    stationId: review,
    body: 'cli/src/commands/channels.ts:73 With no channels, say how to add one.',
    at: at(13),
    voice: 'world',
    source: 'github',
    kind: 'message',
  });
  const relaying = await run(review, at(14));
  await note({
    stationId: review,
    body: 'A comment on the pull request (#157) asks for a change at channels.ts:73.',
    at: at(15),
    voice: 'station',
    runId: relaying,
    kind: 'passed',
  });

  return {
    lineId,
    taskId: TaskId.of(taskId),
    implementation,
    review,
    built,
    reviewed,
    asking,
    relaying,
  };
};

const sentBackTask = async () => {
  const { lineId, taskId, implementation, review, run, note } =
    await taskOnLine();
  const built = await run(implementation, at(1));
  await note({
    stationId: implementation,
    body: 'Added the search.',
    at: at(4),
    voice: 'station',
    runId: built,
    kind: 'passed',
  });
  const reviewed = await run(review, at(5));
  await note({
    stationId: review,
    body: 'medium: the new endpoint has no tests.',
    at: at(9),
    voice: 'station',
    runId: reviewed,
    kind: 'passed',
  });

  return {
    lineId,
    taskId: TaskId.of(taskId),
    implementation,
    review,
    built,
    reviewed,
  };
};

const recordingOver = (
  lineId: string,
  implementation: string,
  review: string,
) => {
  const added: Correction[] = [];
  const service = new RecordCorrections(
    work,
    partial<PeoplePort>({
      viewerOf: async () => partial<TeamViewer>({}),
    }),
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({
          id: LineId.of(lineId),
          stations: [
            {
              id: StationId.of(implementation),
              name: 'Implementation',
              prompt: null,
              delivers: 'itself' as const,
              deliveryNote: null,
            },
            {
              id: StationId.of(review),
              name: 'Code Review',
              prompt: null,
              delivers: 'itself' as const,
              deliveryNote: null,
            },
          ],
        }),
    }),
    partial<CorrectionRepository>({
      withKey: async () => null,
      add: async (correction) => {
        added.push(correction);
      },
      readCauseLater: async () => {},
    }),
    partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
    partial<TaskGroupingRepository>({ ofTask: async () => null }),
    { generate: () => randomUUID() },
    { inTransaction: (unit) => unit() },
    silentLogger,
    { now: () => new Date(), sleep: async () => {} },
    { mergedAt: async () => new Map() },
  );

  return { service, added };
};

describe('the history of a task', () => {
  it('reads the handover note each run passed the task on with', async () => {
    const { built, reviewed } = await sentBackTask();

    expect(
      await history.handoverNotes([
        RunId.of(reviewed),
        RunId.of(built),
        RunId.of(randomUUID()),
      ]),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          runId: RunId.of(reviewed),
          voice: 'station',
          text: 'medium: the new endpoint has no tests.',
        }),
        expect.objectContaining({
          runId: RunId.of(built),
          text: 'Added the search.',
        }),
      ]),
    );
    expect(await history.handoverNotes([RunId.of(randomUUID())])).toEqual([]);
    expect(await history.handoverNotes([])).toEqual([]);
  });

  it('names the note a person sent a run’s work back with, by a move or by words at the run’s station, and none for a run the line moved on (R11-P3-49 follow-up)', async () => {
    const { taskId, implementation, review, run, note } = await taskOnLine();
    const built = await run(implementation, at(1));
    await note({
      stationId: implementation,
      body: 'Added the search.',
      at: at(4),
      voice: 'station',
      runId: built,
      kind: 'passed',
      move: { to: review, by: 'run', who: null, why: null },
    });
    const reviewed = await run(review, at(5));
    await note({
      stationId: review,
      body: 'Found nothing.',
      at: at(9),
      voice: 'station',
      runId: reviewed,
      kind: 'passed',
    });
    await note({
      stationId: review,
      body: 'Moved to Implementation.',
      at: at(10),
      voice: 'station',
      kind: 'passed',
      move: {
        to: implementation,
        by: 'person',
        who: 'user_1',
        why: 'RUNBOOK still describes the old endpoint.',
      },
    });
    const rebuilt = await run(implementation, at(11));
    await note({
      stationId: implementation,
      body: 'Updated the RUNBOOK.',
      at: at(12),
      voice: 'station',
      runId: rebuilt,
      kind: 'passed',
      move: { to: review, by: 'run', who: null, why: null },
    });
    const reviewedAgain = await run(review, at(13));
    await note({
      stationId: review,
      body: 'Found nothing.',
      at: at(14),
      voice: 'station',
      runId: reviewedAgain,
      kind: 'passed',
    });
    await note({
      stationId: review,
      body: 'The README must list the change too.',
      at: at(15),
      voice: 'person',
      authorId: 'user_1',
      kind: 'message',
    });

    const notes = await history.personNotesAfter(
      [built, reviewed, rebuilt, reviewedAgain].map((each) => RunId.of(each)),
    );

    expect([...notes]).toEqual(
      expect.arrayContaining([
        [reviewed, { taskId: TaskId.of(taskId), position: 2 }],
        [reviewedAgain, { taskId: TaskId.of(taskId), position: 5 }],
      ]),
    );
    expect(notes.size).toBe(2);
    expect(await history.personNotesAfter([])).toEqual(new Map());
    // The station a send-back's note was written at is the station of the run whose work it sent back.
    expect(await history.noteStation(TaskId.of(taskId), 2)).toEqual(
      StationId.of(review),
    );
    expect(await history.noteStation(TaskId.of(taskId), 99)).toBeNull();
  });

  it('says when a person dismissed what a task asked of them, and nothing of what they approved', async () => {
    const { taskId, implementation, note } = await taskOnLine();
    const asked = (status: 'approved' | 'dismissed', decidedAt: Date) =>
      note({
        stationId: implementation,
        kind: 'asked',
        form: 'approval',
        voice: 'station',
        body: 'May I push?',
        at: at(1),
        approval: {
          subject: {
            kind: 'harness-permission',
            harness: 'claude-code',
            asks: 'ask_1',
            title: 'Push',
            input: '{}',
            called: null,
          },
          stationId: implementation,
          because: 'It changes the repository.',
          status,
          decidedBy: 'user_1',
          decidedAt: decidedAt.toISOString(),
          reason: null,
          spent: false,
        },
      });
    await asked('approved', at(2));
    await asked('dismissed', at(3));

    expect(await history.dismissals(TaskId.of(taskId))).toEqual([at(3)]);
    expect(await history.dismissals(TaskId.of(randomUUID()))).toEqual([]);
  });

  it('lists the agent runs of a task in the order they were ordered (R8-22)', async () => {
    const {
      taskId,
      implementation,
      review,
      built,
      reviewed,
      asking,
      relaying,
    } = await relayedTask();

    expect(
      (await history.agentRuns(taskId)).map((each) => [
        each.runId.value,
        each.stationId.value,
      ]),
    ).toEqual([
      [built, implementation],
      [reviewed, review],
      [asking, implementation],
      [relaying, review],
    ]);
    expect(await history.agentRuns(TaskId.of(randomUUID()))).toEqual([]);
  });

  it('says when each run of a task wrote its pull request’s title and description (R8-22b)', async () => {
    const { taskId, built, reviewed } = await relayedTask();
    const used = (
      runId: string,
      minute: number,
      inputs: Record<string, string>,
      failed = false,
    ) =>
      db.insert(schema.toolUse).values({
        useId: randomUUID(),
        runId,
        attempt: 1,
        tool: 'pull-request',
        inputs,
        output: '{}',
        failed,
        at: at(minute),
      });

    await used(reviewed, 5, { title: 'api: add channels' });
    await used(reviewed, 6, { title: 'x', repository: ' acme/api ' }, true);
    await used(built, 2, { title: 'api: channels', repository: 'acme/api' });

    expect(await history.pullRequestWrites(taskId)).toEqual([
      { runId: RunId.of(built), repository: 'acme/api', at: at(2) },
      { runId: RunId.of(reviewed), repository: null, at: at(5) },
    ]);
  });

  it('says what each run was ordered on: a hand-over, or a request such as a pull request comment', async () => {
    const { implementation, built, reviewed, asking, relaying } =
      await relayedTask();

    const triggers = await work.triggersOf(
      [reviewed, asking, relaying].map((each) => RunId.of(each)),
    );

    expect(triggers.get(reviewed)).toEqual({
      kind: 'hand-over',
      runId: RunId.of(built),
      stationId: StationId.of(implementation),
    });
    expect(triggers.get(asking)).toEqual({ kind: 'request' });
    expect(triggers.get(relaying)).toEqual({ kind: 'request' });
  });

  it('records no agent review for a run that relays a pull request comment, though Implementation ran before it', async () => {
    const { lineId, taskId, implementation, review, relaying } =
      await relayedTask();
    const { service, added } = recordingOver(lineId, implementation, review);

    await service.passed({
      taskId,
      runId: RunId.of(relaying),
      from: StationId.of(review),
      to: StationId.of(implementation),
      at: at(15),
    });

    expect(added).toEqual([]);
  });

  it('records an agent review of the run whose hand-over the review sends back', async () => {
    const { lineId, taskId, implementation, review, built, reviewed } =
      await sentBackTask();
    const { service, added } = recordingOver(lineId, implementation, review);

    await service.passed({
      taskId,
      runId: RunId.of(reviewed),
      from: StationId.of(review),
      to: StationId.of(implementation),
      at: at(9),
    });

    expect(
      added.map((each) => [each.source, each.runId.value, each.text]),
    ).toEqual([
      ['agent-review', built, 'medium: the new endpoint has no tests.'],
    ]);
  });

  it('records a person’s answer to what the agent asked as a correction for the classifier, but not a decision on an approval (R8-7)', async () => {
    const { lineId, taskId, implementation, review, run, note } =
      await taskOnLine();
    const asked = await run(implementation, at(1));
    await note({
      stationId: implementation,
      body: 'Should the glossary say job or run?',
      at: at(2),
      voice: 'station',
      runId: asked,
      kind: 'asked',
    });
    await note({
      stationId: implementation,
      body: 'Run, never job. Fix WRITING.md too.',
      at: at(3),
      voice: 'person',
      authorId: 'user_1',
      kind: 'answered',
    });
    await note({
      stationId: implementation,
      body: 'Approved.',
      at: at(4),
      voice: 'person',
      authorId: 'user_1',
      kind: 'answered',
      form: 'decision',
    });
    const { service, added } = recordingOver(lineId, implementation, review);

    await service.noted(TaskId.of(taskId), 1, 'answered');
    await service.noted(TaskId.of(taskId), 2, 'answered');

    expect(
      added.map((each) => [each.source, each.runId.value, each.text]),
    ).toEqual([['message', asked, 'Run, never job. Fix WRITING.md too.']]);
  });

  it('keeps a person’s answer to a run that hit its usage limit out of what corrects the station (R11-P3-7)', async () => {
    const { lineId, taskId, implementation, review, run, note } =
      await taskOnLine();
    const stopped = await run(implementation, at(1));
    await note({
      stationId: implementation,
      body: 'The run failed: You have hit your 5-hour limit.',
      at: at(2),
      voice: 'station',
      runId: stopped,
      kind: 'asked',
      failure: { source: 'run', code: 'usage-limited', occurrences: 1 },
    });
    await note({
      stationId: implementation,
      body: 'The limit has reset; try again.',
      at: at(3),
      voice: 'person',
      authorId: 'user_1',
      kind: 'answered',
    });
    const { service, added } = recordingOver(lineId, implementation, review);

    await service.noted(TaskId.of(taskId), 1, 'answered');

    expect(
      added.map((each) => [each.text, each.outside, each.faultsItsRun]),
    ).toEqual([
      ['The limit has reset; try again.', 'infrastructure-stop', false],
    ]);
  });
});

// The notes a task keeps when the line's move back to Implementation waits on a hold: the review run is put on hold, the happening arrives while held, the line resumes, and the next review run ends with the line's move. The move names the happening only since R11-P3-49's follow-up; an older one names none.
const heldMoveTask = async (happening: string, why: string, named = true) => {
  const { implementation, review, run, note } = await taskOnLine();
  const built = await run(implementation, at(1));
  await note({
    stationId: implementation,
    body: 'Added the channels commands.',
    at: at(3),
    voice: 'station',
    runId: built,
    kind: 'passed',
    move: { to: review, by: 'run', who: null, why: null },
  });
  const reviewed = await run(review, at(4));
  await note({
    stationId: review,
    body: 'Hold the review here.',
    at: at(5),
    voice: 'person',
    authorId: 'user_1',
    kind: 'passed',
    form: 'held',
  });
  await note({
    stationId: review,
    body: `${why} It moves to Implementation when the line resumes.`,
    at: at(6),
    voice: 'world',
    source: 'github',
    kind: 'message',
  });
  await note({
    stationId: review,
    body: 'Resumed the line.',
    at: at(7),
    voice: 'person',
    authorId: 'user_1',
    kind: 'passed',
    form: 'resumed',
  });
  await note({
    stationId: review,
    body: 'Moves to Implementation after the next run.',
    at: at(7),
    voice: 'world',
    kind: 'message',
    deferredMove: named
      ? { to: implementation, why, happening }
      : { to: implementation },
  });
  const next = await run(review, at(8));
  await note({
    stationId: review,
    body: 'Moved to Implementation.',
    at: at(9),
    voice: 'station',
    runId: next,
    kind: 'passed',
    move: named
      ? { to: implementation, by: 'line', who: null, why, happening }
      : { to: implementation, by: 'line', who: null, why: null },
  });

  return { built, reviewed };
};

describe('a line move a hold kept until the line resumed (R11-P3-49)', () => {
  const sides = (returns: ReadonlyMap<string, string | null>, run: string) => {
    const conflictOnly = conflictOnlyRunsOf([], returns);
    const runs = new Set([run]);

    return calibrationOriginalsOf([RunId.of(run)], runs, runs, {
      cameBack: runs,
      faulted: new Set(),
      awaiting: new Set(),
      conflictOnly,
      conflictAfterDone: new Set(),
      laterRuns: new Map(),
      sentBackByPerson: new Set(),
      keptWork: new Map(),
    });
  };

  it('names the happening of the move, so a conflict with the base reads conflict-only', async () => {
    const { built } = await heldMoveTask(
      'github.pull_request.conflicted',
      'The pull request conflicts with its base branch.',
    );
    const returns = await work.lineReturnsOf([RunId.of(built)]);

    expect([...returns]).toEqual([[built, 'github.pull_request.conflicted']]);
    expect(sides(returns, built)).toMatchObject({
      sentBack: new Set(),
      conflictOnly: new Set([built]),
      unattributed: new Set(),
    });
  });

  it('reads a move for checks that failed as unattributed, not sent back', async () => {
    const { built } = await heldMoveTask(
      'github.checks.failed',
      'The checks failed on the pull request.',
    );
    const returns = await work.lineReturnsOf([RunId.of(built)]);

    expect([...returns]).toEqual([[built, 'github.checks.failed']]);
    expect(sides(returns, built)).toMatchObject({
      sentBack: new Set(),
      conflictOnly: new Set(),
      unattributed: new Set([built]),
    });
  });

  it('reads an older held move that names no happening as unattributed, even for a conflict', async () => {
    const { built } = await heldMoveTask(
      'github.pull_request.conflicted',
      'The pull request conflicts with its base branch.',
      false,
    );
    const returns = await work.lineReturnsOf([RunId.of(built)]);

    expect([...returns]).toEqual([[built, null]]);
    expect(sides(returns, built)).toMatchObject({
      conflictOnly: new Set(),
      unattributed: new Set([built]),
    });
  });
});

describe('a line move after a run handed over as done (R11-P1-90)', () => {
  const reviewHandedOverDone = async (happening: string) => {
    const { implementation, review, run, note } = await taskOnLine();
    const built = await run(implementation, at(1));
    await note({
      stationId: implementation,
      body: 'Added the channels commands.',
      at: at(2),
      voice: 'station',
      runId: built,
      kind: 'passed',
      move: { to: review, by: 'run', who: null, why: null },
    });
    const reviewed = await run(review, at(3));
    await note({
      stationId: review,
      body: 'Merges cleanly: yes.',
      at: at(4),
      voice: 'station',
      runId: reviewed,
      kind: 'passed',
    });
    await note({
      stationId: review,
      body: 'Moved to Implementation.',
      at: at(5),
      voice: 'world',
      kind: 'passed',
      move: {
        to: implementation,
        by: 'line',
        who: null,
        why: 'The pull request conflicts with its base branch.',
        happening,
      },
    });

    return { built, reviewed };
  };

  it('names the happening of the line’s move on from a review that handed over as done, and of no run that moved the task itself', async () => {
    const { built, reviewed } = await reviewHandedOverDone(
      'github.pull_request.conflicted',
    );
    const moves = await work.lineMovesAfterDoneOf([
      RunId.of(built),
      RunId.of(reviewed),
    ]);

    expect([...moves]).toEqual([[reviewed, 'github.pull_request.conflicted']]);
    expect([...movedOnForConflictAfterDoneOf([], moves)]).toEqual([reviewed]);
    expect(
      calibrationOriginalsOf(
        [RunId.of(reviewed)],
        new Set([reviewed]),
        new Set([reviewed]),
        {
          cameBack: new Set(),
          faulted: new Set(),
          awaiting: new Set(),
          conflictOnly: conflictOnlyRunsOf([], new Map(), moves),
          conflictAfterDone: movedOnForConflictAfterDoneOf([], moves),
          laterRuns: new Map(),
          sentBackByPerson: new Set(),
          keptWork: new Map(),
        },
      ),
    ).toMatchObject({
      uncorrected: new Set(),
      conflictOnly: new Set([reviewed]),
    });
  });

  it('names no move for a review the station ran again before the line moved the task on', async () => {
    const { implementation, review, run, note } = await taskOnLine();
    const first = await run(review, at(1));
    await note({
      stationId: review,
      body: 'Merges cleanly: yes.',
      at: at(2),
      voice: 'station',
      runId: first,
      kind: 'passed',
    });
    const again = await run(review, at(3));
    await note({
      stationId: review,
      body: 'Still merges cleanly.',
      at: at(4),
      voice: 'station',
      runId: again,
      kind: 'passed',
    });
    await note({
      stationId: review,
      body: 'Moved to Implementation.',
      at: at(5),
      voice: 'world',
      kind: 'passed',
      move: {
        to: implementation,
        by: 'line',
        who: null,
        why: 'The pull request conflicts with its base branch.',
        happening: 'github.pull_request.conflicted',
      },
    });

    const moves = await work.lineMovesAfterDoneOf([
      RunId.of(first),
      RunId.of(again),
    ]);

    expect([...moves]).toEqual([[again, 'github.pull_request.conflicted']]);
  });

  it('names a move on for merged pull request too, which is no conflict', async () => {
    const { reviewed } = await reviewHandedOverDone(
      'github.pull_request.merged',
    );
    const moves = await work.lineMovesAfterDoneOf([RunId.of(reviewed)]);

    expect([...moves]).toEqual([[reviewed, 'github.pull_request.merged']]);
    expect([...movedOnForConflictAfterDoneOf([], moves)]).toEqual([]);
  });
});
