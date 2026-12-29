import { randomUUID } from 'node:crypto';

import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import { runJournalReadings } from '@runs/application/ports/run-journal-readings.fake-spec';
import type { JournalEntry } from '@runs/application/ports/run-journal.port';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { DrizzleRunJournals } from '@runs/infrastructure/persistence/drizzle/readers/run-journals';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TouchedFiles } from '@work/application/services/touched-files';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { LineRepositories } from '@work/domain/value-objects/line-repositories.vo';
import { DrizzleRunJournalReader } from '@work/infrastructure/persistence/drizzle/readers/run-journal.reader';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import {
  connected,
  entryOf,
  said,
  toolChanged,
} from './support/harness-events';
import { silentLogger } from './support/logger';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';

let database: TestDatabase;
let db: DrizzleDatabase;
let journal: DrizzleRunJournal;
let reader: DrizzleRunJournalReader;

beforeAll(async () => {
  database = await openDatabase('run_journal_changes');
  db = database.db;
  journal = new DrizzleRunJournal(new DrizzleContext(db), new SystemClock());
  reader = new DrizzleRunJournalReader(
    db,
    new DrizzleRunJournals(db),
    silentLogger,
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const API = Repository.of('acme/api');
const WEB = Repository.of('acme/web');

type Notification =
  | { call: string }
  | { edit: string; path: string }
  | { hook: string }
  | { chunk: string };

const EDIT = { title: 'Edit', input: { file: 'a large input' } };

const entryAt = (seq: number, each: Notification): JournalEntry => {
  const at = new Date(Date.UTC(2026, 8, 27, 9, 0, seq));

  if ('hook' in each) {
    return {
      seq,
      type: 'step.ended',
      at,
      message: each.hook,
      data: Buffer.from(JSON.stringify({ output: 'hi' })).toString('base64'),
    };
  }
  if ('call' in each) {
    return entryOf(
      seq,
      at,
      toolChanged({ id: each.call, ...EDIT, status: 'pending' }),
    );
  }
  if ('edit' in each) {
    return entryOf(
      seq,
      at,
      toolChanged({
        id: each.edit,
        ...EDIT,
        status: 'completed',
        output: 'x'.repeat(10_000),
        files: [
          {
            path: each.path,
            operation: 'update',
            before: 'before',
            after: 'after',
          },
        ],
      }),
    );
  }
  return entryOf(seq, at, said(each.chunk));
};

const entries = (...notifications: Notification[]): JournalEntry[] => [
  entryOf(1, new Date(Date.UTC(2026, 8, 27, 9, 0, 1)), connected()),
  ...notifications.map((each, index) => entryAt(index + 2, each)),
];

const runOf = async (
  taskId: string,
  folders: readonly string[],
  createdAt: Date,
): Promise<RunId> => {
  const runId = randomUUID();

  await db.insert(schema.run).values({
    id: runId,
    workspaceId: 'ws_1',
    harness: 'dev',
    ...requestedByTask(taskId),
    state: 'claimed',
    spec: {
      checkouts: folders.map((path) => ({
        remote: 'spotlight:repository',
        path,
      })),
    },
    createdAt,
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      taskId,
      stationId: 'station_1',
      orderedAt: createdAt,
    }),
  );

  return RunId.of(runId);
};

const requeued = async (runId: RunId, attempt: number) => {
  await db
    .update(schema.run)
    .set({ attempt })
    .where(eq(schema.run.id, runId.value));
};

const at = (minute: number) => new Date(Date.UTC(2026, 8, 27, 8, minute));

describe('reading what a task’s runs changed', () => {
  it('names the paths each run changed on the attempt it is on, with its own checkouts', async () => {
    const taskId = randomUUID();
    const first = await runOf(taskId, ['api', 'web'], at(0));
    const second = await runOf(taskId, ['api', ' '], at(1));
    const quiet = await runOf(taskId, ['api'], at(2));
    const elsewhere = await runOf(randomUUID(), ['api'], at(3));

    await journal.append(
      RunAttempt.of(first, 1),
      entries(
        { hook: 'working copy ready' },
        { call: 'call_1' },
        { chunk: 'Retrying uploads.' },
        { edit: 'call_1', path: '/runs/r1/api/src/uploads.ts' },
        { call: 'call_2' },
        { edit: 'call_2', path: '/runs/r1/web/src/Upload.tsx' },
      ),
    );
    await journal.append(
      RunAttempt.of(second, 1),
      entries(
        { call: 'call_1' },
        { edit: 'call_1', path: '/runs/r2/api/src/unused.ts' },
      ),
    );
    await requeued(second, 2);
    await journal.append(
      RunAttempt.of(second, 2),
      entries(
        { call: 'call_1' },
        { edit: 'call_1', path: '/runs/r2/api/src/retry.ts' },
      ),
    );
    await journal.append(
      RunAttempt.of(quiet, 1),
      entries({ chunk: 'Nothing to change.' }),
    );
    await journal.append(
      RunAttempt.of(elsewhere, 1),
      entries(
        { call: 'call_1' },
        { edit: 'call_1', path: '/runs/r4/api/src/other.ts' },
      ),
    );

    expect(await reader.changesOfTask(TaskId.of(taskId))).toEqual([
      {
        runId: first.value,
        checkouts: ['api', 'web'],
        paths: ['/runs/r1/api/src/uploads.ts', '/runs/r1/web/src/Upload.tsx'],
      },
      {
        runId: second.value,
        checkouts: ['api'],
        paths: ['/runs/r2/api/src/retry.ts'],
      },
    ]);
  });

  it('names the same paths the full journal shows as changes', async () => {
    const taskId = randomUUID();
    const runId = await runOf(taskId, ['api'], at(10));

    await journal.append(
      RunAttempt.of(runId, 1),
      entries(
        { call: 'call_1' },
        { edit: 'call_1', path: '/runs/r1/api/src/draft.ts' },
        { edit: 'call_1', path: '/runs/r1/api/src/uploads.ts' },
        { chunk: 'Now the retry.' },
        { call: 'call_2' },
        { edit: 'call_2', path: '/runs/r1/api/src/retry.ts' },
      ),
    );

    const read = firstOf(await reader.changesOfTask(TaskId.of(taskId)));
    const full = firstOf(await new DrizzleRunJournals(db).ofRuns([runId]));

    expect(read?.paths).toEqual(
      full?.steps.flatMap((step) =>
        step.change !== null && step.change.path !== ''
          ? [step.change.path]
          : [],
      ),
    );
  });

  it('names nothing for a task no run of which changed a file', async () => {
    const taskId = randomUUID();
    const runId = await runOf(taskId, ['api'], at(20));

    await journal.append(
      RunAttempt.of(runId, 1),
      entries({ chunk: 'Looked, changed nothing.' }),
    );

    expect(await reader.changesOfTask(TaskId.of(taskId))).toEqual([]);
    expect(await reader.changesOfTask(TaskId.of(randomUUID()))).toEqual([]);
  });

  it('gives the files a task touched in the repositories its line works', async () => {
    const taskId = randomUUID();
    const runId = await runOf(taskId, ['api', 'web', 'docs'], at(30));

    await journal.append(
      RunAttempt.of(runId, 1),
      entries(
        { call: 'call_1' },
        { edit: 'call_1', path: '/runs/r1/api/src/uploads.ts' },
        { call: 'call_2' },
        { edit: 'call_2', path: '/runs/r1/docs/uploads.md' },
        { call: 'call_3' },
        { edit: 'call_3', path: '/tmp/scratch.ts' },
        { call: 'call_4' },
        { edit: 'call_4', path: '/runs/r1/api/src/uploads.ts' },
        { call: 'call_5' },
        { edit: 'call_5', path: '/runs/r1/web/src/Upload.tsx' },
      ),
    );

    const touched = await new TouchedFiles(
      reader,
      partial<PullRequestPort>({
        changedIn: async () => ({ paths: [], complete: true }),
      }),
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      { now: () => new Date(), sleep: () => new Promise(() => {}) },
      runJournalReadings(),
    ).onTask(
      partial<Task>({
        id: TaskId.of(taskId),
        workspaceId: WorkspaceId.of('ws_1'),
        reviewedHead: null,
        pullRequests: [],
      }),
      partial<LineMap>({
        repositories: partial<LineRepositories>({ all: [API, WEB] }),
      }),
    );

    expect(
      touched.map((each) => `${each.repository.value}:${each.path}`),
    ).toEqual(['acme/api:src/uploads.ts', 'acme/web:src/Upload.tsx']);
  });
});
