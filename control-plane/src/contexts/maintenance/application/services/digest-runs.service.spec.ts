import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import {
  type RunDigest,
  runDigestKeyOf,
  type StoredRunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { InvalidRunDigestError } from '@maintenance/domain/exceptions/invalid-run-digest.error';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import type { AttemptTrail } from '@maintenance/domain/value-objects/run-trail';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const DAY_MS = 24 * 60 * 60 * 1000;

const SHAPE = 2;

type Attempt = readonly [runId: string, attempt: number];

const keyOf = ([runId, attempt]: Attempt): string =>
  runDigestKeyOf(RunId.of(runId), attempt);

const trailOf = (
  [runId, attempt]: Attempt,
  readable: boolean,
): AttemptTrail => ({
  runId: RunId.of(runId),
  attempt,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  taskId: TaskId.of('task_1'),
  recordedAt: NOW,
  trail: readable
    ? {
        steps: 3,
        calls: [
          {
            step: 0,
            server: null,
            tool: 'Bash',
            kind: 'execute',
            title: 'npm test',
            input: null,
            output: `Error: no tests in attempt ${attempt}`,
            failed: true,
            startedAt: NOW,
          },
        ],
        spending: [],
      }
    : null,
});

const world = (input: {
  attempts: readonly Attempt[];
  unreadable?: readonly string[];
  broken?: readonly string[];
  stored?: readonly (readonly [Attempt, number])[];
}) => {
  const added = new Map<string, RunDigest>();
  const saved: RunDigest[] = [];
  const read: string[] = [];
  const sinces: Date[] = [];
  const logged: unknown[] = [];
  const stored = new Map<string, StoredRunDigest>(
    (input.stored ?? []).map(([attempt, shape]) => [
      keyOf(attempt),
      { runId: RunId.of(attempt[0]), attempt: attempt[1], shape, version: 3 },
    ]),
  );
  const trails: RunTrailsPort = {
    recordedAttemptOf: async (runId, attempt) => {
      const { trail: _trail, ...recorded } = trailOf(
        [runId.value, attempt],
        false,
      );

      return recorded;
    },
    trailOf: async (runId, attempt) => {
      const key = runDigestKeyOf(runId, attempt);
      read.push(key);

      if (input.broken?.includes(key)) {
        throw new InvalidRunDigestError('cannot be read');
      }

      return trailOf([runId.value, attempt], !input.unreadable?.includes(key))
        .trail;
    },
    recordedAttemptsOf: async () => new Map(),
    recordedTaskAttemptsSince: async (since, after, max) => {
      sinces.push(since);
      const from = after === null ? 0 : Number(after);
      const page = input.attempts.slice(from, from + max);

      return {
        read: page.length,
        attempts: page.map(([runId, attempt]) => ({
          runId: RunId.of(runId),
          attempt,
        })),
        next: from + max < input.attempts.length ? String(from + max) : null,
      };
    },
  };
  const digests = partial<RunDigestRepository>({
    add: async (digest) => {
      if (!added.has(digest.key) && !stored.has(digest.key)) {
        added.set(digest.key, digest);
        stored.set(digest.key, { ...digest, version: 0 });
      }
    },
    save: async (digest) => {
      saved.push(digest);
    },
    storedOf: async (attempts) =>
      new Map(
        attempts.flatMap((each) => {
          const found = stored.get(runDigestKeyOf(each.runId, each.attempt));
          return found
            ? [[runDigestKeyOf(each.runId, each.attempt), found]]
            : [];
        }),
      ),
  });
  const logger = partial<LoggerPort>({
    error: (fields: unknown) => {
      logged.push(fields);
    },
  });

  return {
    added,
    saved,
    read,
    sinces,
    logged,
    digesting: new DigestRuns(
      trails,
      digests,
      { now: () => NOW, sleep: async () => {} },
      logger,
      SHAPE,
    ),
  };
};

describe('digesting run attempts', () => {
  it('digests each attempt on its own, once, however often its usage is recorded', async () => {
    const { added, read, digesting } = world({ attempts: [] });

    await digesting.usageRecorded(RunId.of('run_1'), 1);
    await digesting.usageRecorded(RunId.of('run_1'), 1);
    await digesting.usageRecorded(RunId.of('run_1'), 2);

    expect([...added.keys()]).toEqual(['run_1:1', 'run_1:2']);
    expect(read).toEqual(['run_1:1', 'run_1:2']);
    expect(added.get('run_1:2')?.failures[0]?.errorLine).toBe(
      'Error: no tests in attempt 2',
    );
  });

  it('keeps an unreadable digest for an attempt whose journal cannot be read', async () => {
    const { added, digesting } = world({
      attempts: [],
      unreadable: ['run_1:1'],
    });

    await digesting.usageRecorded(RunId.of('run_1'), 1);

    expect([
      added.get('run_1:1')?.state,
      added.get('run_1:1')?.failures,
    ]).toEqual(['unreadable', []]);
  });

  it('logs an attempt it cannot digest, keeps an undigestible digest of it and goes on', async () => {
    const { added, logged, digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
        ['run_3', 1],
      ],
      broken: ['run_2:1'],
      unreadable: ['run_3:1'],
    });

    expect(await digesting.page({ after: null, limit: 10 })).toEqual({
      read: 3,
      digested: 1,
      unreadable: 1,
      undigestible: 1,
      next: null,
    });
    expect(
      [...added.values()].map((each) => [each.key, each.state, each.failures]),
    ).toEqual([
      ['run_1:1', 'digested', [expect.anything()]],
      ['run_2:1', 'undigestible', []],
      ['run_3:1', 'unreadable', []],
    ]);
    expect(logged).toEqual([
      expect.objectContaining({ runId: 'run_2', attempt: 1 }),
    ]);

    const again = await digesting.page({ after: null, limit: 10 });
    expect([again.digested, again.unreadable, again.undigestible]).toEqual([
      0, 0, 0,
    ]);
  });

  it('digests an undigestible attempt again once the shape of the digests changes', async () => {
    const { added, saved, digesting } = world({
      attempts: [['run_2', 1]],
      stored: [[['run_2', 1], SHAPE - 1]],
    });

    expect(await digesting.page({ after: null, limit: 10 })).toMatchObject({
      digested: 1,
      undigestible: 0,
    });
    expect(added.size).toBe(0);
    expect(saved.map((each) => [each.key, each.state, each.shape])).toEqual([
      ['run_2:1', 'digested', SHAPE],
    ]);
  });

  it('pages through the attempts of the last 30 days, digests the new and the older shapes, and skips the current ones', async () => {
    const attempts: Attempt[] = [
      ['run_1', 1],
      ['run_1', 2],
      ['run_2', 1],
      ['run_3', 1],
      ['run_4', 1],
    ];
    const { added, saved, sinces, digesting } = world({
      attempts,
      stored: [
        [['run_1', 2], SHAPE - 1],
        [['run_2', 1], SHAPE],
      ],
    });

    const first = await digesting.page({ after: null, limit: 2 });
    const second = await digesting.page({ after: first.next, limit: 2 });
    const third = await digesting.page({ after: second.next, limit: 2 });

    expect(
      [first, second, third].map((each) => [each.digested, each.next]),
    ).toEqual([
      [2, '2'],
      [1, '4'],
      [1, null],
    ]);
    expect([...added.keys()]).toEqual(['run_1:1', 'run_3:1', 'run_4:1']);
    expect(saved.map((each) => [each.key, each.version, each.shape])).toEqual([
      ['run_1:2', 3, SHAPE],
    ]);
    expect(sinces[0]).toEqual(new Date(NOW.getTime() - 30 * DAY_MS));

    const again = await digesting.page({ after: null, limit: 10 });
    expect([again.digested, again.unreadable, again.undigestible]).toEqual([
      1, 0, 0,
    ]);
  });
});
