import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import {
  type RunDigest,
  type RunDigestState,
  runDigestKeyOf,
  type StoredRunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import type { AttemptTrail } from '@maintenance/domain/value-objects/run-trail';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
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
            journalStep: 0,
            subagentId: null,
            server: null,
            tool: 'Bash',
            kind: 'execute',
            title: 'npm test',
            paths: [],
            input: null,
            inputCut: false,
            output: {
              head: `Error: no tests in attempt ${attempt}`,
              omittedLines: 0,
              tail: '',
              failureLines: [`Error: no tests in attempt ${attempt}`],
            },
            failed: true,
            startedAt: NOW,
          },
        ],
        spending: [],
        timing: null,
      }
    : null,
});

class Outage extends Error {}

const world = (input: {
  attempts: readonly Attempt[];
  unreadable?: readonly string[];
  broken?: readonly string[];
  down?: readonly string[];
  refused?: Set<string>;
  stored?: readonly (readonly [Attempt, number, RunDigestState?])[];
  recordedAt?: Readonly<Record<string, Date>>;
}) => {
  const unreadable = new Set(input.unreadable);
  const reported: unknown[] = [];
  const added = new Map<string, RunDigest>();
  const saved: RunDigest[] = [];
  const read: string[] = [];
  const sinces: Date[] = [];
  const logged: unknown[] = [];
  const recordedReads: string[] = [];
  const stored = new Map<string, StoredRunDigest>(
    (input.stored ?? []).map(([attempt, shape, state = 'digested']) => [
      keyOf(attempt),
      {
        runId: RunId.of(attempt[0]),
        attempt: attempt[1],
        state,
        shape,
        version: 3,
      },
    ]),
  );
  const trails: RunTrailsPort = {
    recordedAttemptOf: async (runId, attempt) => {
      recordedReads.push(runDigestKeyOf(runId, attempt));
      const { trail: _trail, ...recorded } = trailOf(
        [runId.value, attempt],
        false,
      );

      return recorded;
    },
    trailOf: async (runId, attempt) => {
      const key = runDigestKeyOf(runId, attempt);
      read.push(key);

      if (input.down?.includes(key)) {
        throw new Outage('the database is down');
      }

      if (input.broken?.includes(key)) {
        return {
          kind: 'unbuilt',
          error: new TypeError(
            "Cannot read properties of undefined (reading 'id')",
          ),
        };
      }

      const { trail } = trailOf([runId.value, attempt], !unreadable.has(key));

      return trail ? { kind: 'read', trail } : { kind: 'missing' };
    },
    recordedAttemptsOf: async () => new Map(),
    recordedTaskAttemptsSince: async (since, after, max) => {
      sinces.push(since);
      const from = after === null ? 0 : Number(after);
      const page = input.attempts.slice(from, from + max);

      return {
        read: page.length,
        attempts: page.map((each) => {
          const { trail: _trail, ...recorded } = trailOf(each, false);

          return {
            ...recorded,
            recordedAt: input.recordedAt?.[keyOf(each)] ?? recorded.recordedAt,
          };
        }),
        next: from + max < input.attempts.length ? String(from + max) : null,
      };
    },
  };
  const digests = partial<RunDigestRepository>({
    add: async (digest) => {
      if (input.refused?.has(digest.key) === true) {
        throw new Error('the row is refused');
      }

      if (!added.has(digest.key) && !stored.has(digest.key)) {
        added.set(digest.key, digest);
        stored.set(digest.key, { ...digest, version: 0 });
      }
    },
    save: async (digest) => {
      saved.push(digest);
      stored.set(digest.key, { ...digest, version: digest.version + 1 });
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
  const reports = partial<ErrorReportsPort>({
    report: (error: unknown) => {
      reported.push(error);
    },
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
    recordedReads,
    reported,
    unreadable,
    stored,
    digesting: new DigestRuns(
      trails,
      digests,
      { now: () => NOW, sleep: async () => {} },
      logger,
      reports,
      SHAPE,
      { isOutage: (error) => error instanceof Outage },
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

  it('logs and reports an attempt whose trail cannot be built, keeps an undigestible digest of it and goes on', async () => {
    const { added, logged, reported, digesting } = world({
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
      failed: [],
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
    expect(reported).toEqual([expect.any(TypeError)]);

    const again = await digesting.page({ after: null, limit: 10 });
    expect([again.digested, again.unreadable, again.undigestible]).toEqual([
      0, 0, 0,
    ]);
  });

  it('digests an undigestible attempt again once the shape of the digests changes', async () => {
    const { added, saved, digesting } = world({
      attempts: [['run_2', 1]],
      stored: [[['run_2', 1], SHAPE - 1, 'undigestible']],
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

  it('keeps an undigestible digest of an attempt whose trail cannot be built when its usage is recorded, and reports it', async () => {
    const { added, reported, digesting } = world({
      attempts: [],
      broken: ['run_1:1'],
    });

    await expect(
      digesting.usageRecorded(RunId.of('run_1'), 1),
    ).resolves.toBeUndefined();
    expect(added.get('run_1:1')?.state).toBe('undigestible');
    expect(reported).toHaveLength(1);
  });

  it('pages past an attempt whose trail cannot be built', async () => {
    const { digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
        ['run_3', 1],
      ],
      broken: ['run_1:1', 'run_2:1'],
    });

    const first = await digesting.page({ after: null, limit: 2 });
    const second = await digesting.page({ after: first.next, limit: 2 });

    expect([first.undigestible, first.next]).toEqual([2, '2']);
    expect([second.digested, second.next]).toEqual([1, null]);
  });

  it('digests only the attempts recorded until a time, and ends the paging there', async () => {
    const later = new Date(NOW.getTime() + 60_000);
    const { added, digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
        ['run_3', 1],
        ['run_4', 1],
      ],
      recordedAt: { 'run_2:1': later, 'run_3:1': later, 'run_4:1': later },
    });

    const page = await digesting.page({ after: null, limit: 2, until: NOW });

    expect([page.digested, page.next]).toEqual([1, null]);
    expect([...added.keys()]).toEqual(['run_1:1']);
  });

  it('throws when the trails cannot be read, and keeps no digest', async () => {
    const { added, reported, digesting } = world({
      attempts: [['run_1', 1]],
      down: ['run_1:1'],
    });

    await expect(digesting.page({ after: null, limit: 10 })).rejects.toThrow(
      'the database is down',
    );
    await expect(digesting.usageRecorded(RunId.of('run_1'), 1)).rejects.toThrow(
      'the database is down',
    );
    expect(added.size).toBe(0);
    expect(reported).toEqual([]);
  });

  it('passes over an attempt whose digest cannot be saved, says so, and digests those behind it', async () => {
    const refused = new Set(['run_1:1']);
    const { added, logged, reported, digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
      ],
      refused,
    });
    const run = { runId: RunId.of('run_1'), attempt: 1 };

    expect(await digesting.page({ after: null, limit: 10 })).toMatchObject({
      digested: 1,
      failed: [run],
      next: null,
    });
    expect([...added.keys()]).toEqual(['run_2:1']);
    expect(logged).toMatchObject([{ runId: 'run_1', attempt: 1 }]);
    expect(reported).toHaveLength(1);

    expect(await digesting.triedAgain(run)).toBe(false);
    refused.clear();
    expect(await digesting.triedAgain(run)).toBe(true);
    expect([...added.keys()]).toEqual(['run_2:1', 'run_1:1']);
  });

  it('counts no attempt as tried again while the database is down', async () => {
    const { digesting } = world({ attempts: [], down: ['run_1:1'] });

    await expect(
      digesting.triedAgain({ runId: RunId.of('run_1'), attempt: 1 }),
    ).rejects.toBeInstanceOf(Outage);
  });

  it('passes over an attempt that an outage stopped 5 times in a row, reports it, and digests those behind it', async () => {
    const { added, reported, digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
      ],
      down: ['run_1:1'],
    });
    const page = () => digesting.page({ after: null, limit: 10 });

    for (let stop = 1; stop < 5; stop += 1) {
      await expect(page()).rejects.toThrow('the database is down');
    }

    expect(await page()).toMatchObject({
      digested: 1,
      failed: [{ runId: RunId.of('run_1'), attempt: 1 }],
      next: null,
    });
    expect([...added.keys()]).toEqual(['run_2:1']);
    expect(reported).toHaveLength(1);
  });

  it('leaves out the attempts that wait to be tried again', async () => {
    const { added, digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
      ],
      down: ['run_1:1'],
    });

    expect(
      await digesting.page({
        after: null,
        limit: 10,
        except: [{ runId: RunId.of('run_1'), attempt: 1 }],
      }),
    ).toMatchObject({ digested: 1, failed: [] });
    expect([...added.keys()]).toEqual(['run_2:1']);
  });

  it('reads an unreadable or undigestible attempt again at the current shape, and saves only a changed outcome', async () => {
    const { saved, unreadable, digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
      ],
      unreadable: ['run_1:1'],
      broken: ['run_2:1'],
      stored: [
        [['run_1', 1], SHAPE, 'unreadable'],
        [['run_2', 1], SHAPE, 'undigestible'],
      ],
    });

    const unchanged = await digesting.page({ after: null, limit: 10 });
    expect([
      unchanged.digested,
      unchanged.unreadable,
      unchanged.undigestible,
      saved.length,
    ]).toEqual([0, 0, 0, 0]);

    unreadable.delete('run_1:1');
    const repaired = await digesting.page({ after: null, limit: 10 });

    expect(repaired.digested).toBe(1);
    expect(saved.map((each) => [each.key, each.state])).toEqual([
      ['run_1:1', 'digested'],
    ]);
    expect((await digesting.page({ after: null, limit: 10 })).digested).toBe(0);
  });

  it('replaces a digested digest of an older shape even when its trail can no longer be read, so a detector that needs the newer shape is not blocked', async () => {
    const { saved, digesting } = world({
      attempts: [
        ['run_1', 1],
        ['run_2', 1],
      ],
      unreadable: ['run_1:1'],
      broken: ['run_2:1'],
      stored: [
        [['run_1', 1], SHAPE - 1],
        [['run_2', 1], SHAPE - 1],
      ],
    });

    expect(await digesting.page({ after: null, limit: 10 })).toMatchObject({
      digested: 0,
      unreadable: 1,
      undigestible: 1,
    });
    expect(
      saved.map((each) => [each.key, each.state, each.shape, each.version]),
    ).toEqual([
      ['run_1:1', 'unreadable', SHAPE, 3],
      ['run_2:1', 'undigestible', SHAPE, 3],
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
    const { added, saved, sinces, recordedReads, read, digesting } = world({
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
    expect(recordedReads).toEqual([]);
    expect(read).toEqual(['run_1:1', 'run_1:2', 'run_3:1', 'run_4:1']);

    const again = await digesting.page({ after: null, limit: 10 });
    expect([again.digested, again.unreadable, again.undigestible]).toEqual([
      0, 0, 0,
    ]);
  });

  it('digests no attempt of a page once the process stops', async () => {
    const { added, digesting } = world({ attempts: [['run_1', 1]] });

    await digesting.page({
      after: null,
      limit: 10,
      stopping: AbortSignal.abort(),
    });
    expect(added.size).toBe(0);

    await digesting.page({ after: null, limit: 10 });
    expect(added.size).toBe(1);
  });
});
