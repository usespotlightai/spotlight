import { DecisionSet } from '@change-review/domain/aggregates/decision-set.aggregate';
import {
  Decision,
  type ProposedDecision,
} from '@change-review/domain/entities/decision.entity';
import { DecisionSetVersionConflictError } from '@change-review/domain/exceptions/decision-set-version-conflict.error';
import { DecisionDisputeId } from '@change-review/domain/value-objects/decision-dispute-id.vo';
import { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import { DecisionMerge } from '@change-review/domain/value-objects/decision-merge.vo';
import { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import { FilePath } from '@change-review/domain/value-objects/file-path.vo';
import { WorkingCopyPath } from '@change-review/domain/value-objects/working-copy-path.vo';
import { DrizzleDecisionSetRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/decision-set.repository';
import { DrizzleDecisionReader } from '@change-review/infrastructure/persistence/drizzle/repositories/decision.reader';
import {
  decision,
  decisionDispute,
} from '@change-review/infrastructure/persistence/drizzle/schemas/decision.schema';
import { DecisionsComment } from '@change-review/infrastructure/rendering/decisions-comment';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2026-09-21T10:00:00.000Z');

const FIRST = RunId.of('run_1');
const SECOND = RunId.of('run_2');

const decided = (change: Partial<ProposedDecision> = {}): ProposedDecision => ({
  kind: 'trade-off',
  title: 'Retries uploads in the request',
  why: 'A queue would need a worker the service does not run.',
  alternatives: ['Retry from a queue'],
  paths: ['api/src/uploads.ts'],
  ...change,
});

const recorded = (
  set: DecisionSet,
  runId: RunId,
  decisions: readonly ProposedDecision[],
  at = NOW,
): DecisionSet => {
  let made = set.recorded.length;
  return set.recordFromRun(
    runId,
    decisions.map((each) => {
      made += 1;
      return Decision.of(
        DecisionId.of(`${set.id.value}_${runId.value}_${made}`),
        runId,
        each,
        at,
      );
    }),
  );
};

const merge = (repository: string, at: Date) =>
  DecisionMerge.of({
    repository: Repository.of(repository),
    commit: 'a'.repeat(40),
    at,
  });

const pullIn = (repository: string) =>
  PullRequestUrl.of(`https://github.com/${repository}/pull/7`);

const closing = (at: Date) => ({ at, stateAt: at });

let database: TestDatabase;
let sets: DrizzleDecisionSetRepository;
let next = 0;

const opened = () => {
  next += 1;
  return DecisionSet.open({
    id: DecisionSetId.of(`set_${next}`),
    taskId: TaskId.of(`task_${next}`),
    workspaceId: WorkspaceId.of('ws_1'),
  });
};

beforeAll(async () => {
  database = await openDatabase('decision_sets');
  sets = new DrizzleDecisionSetRepository(new DrizzleContext(database.db), {
    dispatch: async () => {},
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('storing a task’s decisions', () => {
  it('stores the decisions a run recorded, in order, each with its run', async () => {
    const set = opened();
    await sets.add(set);

    await sets.save(
      recorded(set, FIRST, [
        decided({ kind: 'limitation', title: 'Retries only once' }),
        decided(),
      ]),
    );

    const read = await sets.forTask(set.taskId);

    expect(
      read?.decisions.map((each) => [
        each.kind,
        each.title,
        each.recordedIn.value,
        each.journalSteps,
        each.recordedAt,
      ]),
    ).toEqual([
      ['limitation', 'Retries only once', FIRST.value, [], NOW],
      ['trade-off', 'Retries uploads in the request', FIRST.value, [], NOW],
    ]);
    expect(read?.decisions[1]?.alternatives).toEqual(['Retry from a queue']);
  });

  it('keeps what an earlier run decided, with its run, beside what the latest recorded', async () => {
    const set = opened();
    await sets.add(set);
    await sets.save(
      recorded(set, FIRST, [decided(), decided({ title: 'Second' })]),
    );

    const read = await sets.forTask(set.taskId);
    if (!read) throw new Error('not stored');
    await sets.save(
      recorded(read, SECOND, [
        decided({ kind: 'deviation', title: 'Skipped the retry banner' }),
      ]),
    );

    const latest = await sets.forTask(set.taskId);

    expect(
      latest?.decisions.map((each) => [each.title, each.recordedIn.value]),
    ).toEqual([
      ['Retries uploads in the request', FIRST.value],
      ['Second', FIRST.value],
      ['Skipped the retry banner', SECOND.value],
    ]);
  });

  it('keeps one set for a task, even when two runs record its first decisions at once', async () => {
    const first = opened();
    const second = DecisionSet.open({
      id: DecisionSetId.of(`${first.id.value}_twin`),
      taskId: first.taskId,
      workspaceId: first.workspaceId,
    });
    await sets.add(recorded(first, FIRST, [decided()]));

    await expect(
      sets.add(recorded(second, SECOND, [decided()])),
    ).rejects.toThrow(DecisionSetVersionConflictError);
  });

  it('stores the merge of its decisions', async () => {
    const set = opened();
    await sets.add(set);

    await sets.save(
      recorded(set, FIRST, [decided()]).merge(
        pullIn('acme/api'),
        merge('acme/api', NOW),
      ),
    );

    const read = await sets.forTask(set.taskId);

    expect(read?.status.isMerged).toBe(true);
    expect(read?.status.merges[0]?.repository.value).toBe('acme/api');
    expect(read?.status.merges[0]?.at.toISOString()).toBe(NOW.toISOString());
  });

  it('does not write over a set that changed since it was read', async () => {
    const set = opened();
    await sets.add(set);
    await sets.save(recorded(set, FIRST, [decided()]));

    await expect(
      sets.save(recorded(set, SECOND, [decided({ title: 'Second' })])),
    ).rejects.toThrow(DecisionSetVersionConflictError);
  });

  it('deletes a task’s decisions with the task', async () => {
    const set = opened();
    await sets.add(set);
    await sets.save(recorded(set, FIRST, [decided()]));

    const read = await sets.forTask(set.taskId);
    if (!read) throw new Error('not stored');
    await sets.remove(read);

    expect(await sets.forTask(set.taskId)).toBeNull();
    const left = firstOf(
      (
        await database.db.execute(
          sql`select count(*)::int as n from decision where set_id = ${set.id.value}`,
        )
      ).rows,
    );
    expect(left?.n).toBe(0);
  });

  it('stores decisions withdrawn with a closed pull request, and shows them in their order when it reopens', async () => {
    const api = pullIn('acme/api');
    const docs = pullIn('acme/docs');
    const set = opened();
    await sets.add(set);
    await sets.save(
      recorded(set, FIRST, [
        decided({ title: 'First' }),
        decided({ title: 'Second', paths: ['docs/guide.md'] }),
        decided({ title: 'Third' }),
      ]),
    );
    const reader = new DrizzleDecisionReader(new DrizzleContext(database.db));
    const shown = async () =>
      (await reader.ofTask(set.taskId))?.decisions.map((each) => each.title);
    const changed = async (change: (read: DecisionSet) => DecisionSet) => {
      const read = await sets.forTask(set.taskId);
      if (!read) throw new Error('not stored');
      await sets.save(change(read));
    };
    const task = { pullRequests: [api, docs], openPullRequests: [api, docs] };

    await changed((read) => read.closedUnmerged(api, closing(NOW), task));
    expect(await shown()).toEqual(['Second']);

    await changed((read) => read.closedUnmerged(docs, closing(NOW), task));
    expect(await reader.ofTask(set.taskId)).toBeNull();

    await changed((read) =>
      read.reopened(api, new Date(NOW.getTime() + 1_000)),
    );
    expect(await shown()).toEqual(['First', 'Third']);

    // The close it followed, once more.
    await changed((read) => read.closedUnmerged(api, closing(NOW), task));
    expect(await shown()).toEqual(['First', 'Third']);
    expect(
      (await sets.forTask(set.taskId))?.recorded.map((each) => each.title),
    ).toEqual(['First', 'Second', 'Third']);
  });

  it('follows a pull request closed before the task has decisions, and shows none until a run records one', async () => {
    const api = pullIn('acme/api');
    const set = opened();
    const reader = new DrizzleDecisionReader(new DrizzleContext(database.db));
    await sets.add(
      set.closedUnmerged(api, closing(NOW), {
        pullRequests: [api],
        openPullRequests: [],
      }),
    );

    const read = await sets.forTask(set.taskId);
    if (!read) throw new Error('not stored');

    expect(read.pullRequests.map((each) => [each.url, each.closedAt])).toEqual([
      [api, NOW],
    ]);
    expect(await reader.ofTask(set.taskId)).toBeNull();

    await sets.save(recorded(read, FIRST, [decided()]));

    expect((await reader.ofTask(set.taskId))?.decisions).toHaveLength(1);
  });

  it('does not list a decision abandoned before another pull request of its repository merged', async () => {
    const abandoned = pullIn('acme/abandoned');
    const later = PullRequestUrl.of('https://github.com/acme/abandoned/pull/8');
    const set = opened();
    const closed = recorded(set, FIRST, [
      decided({ title: 'Abandoned', paths: ['abandoned/src/uploads.ts'] }),
    ]).closedUnmerged(abandoned, closing(NOW), {
      pullRequests: [abandoned],
      openPullRequests: [abandoned],
    });
    await sets.add(
      recorded(closed, SECOND, [
        decided({ title: 'Merged', paths: ['abandoned/src/uploads.ts'] }),
      ]).merge(later, merge('acme/abandoned', NOW)),
    );

    const found = await new DrizzleDecisionReader(
      new DrizzleContext(database.db),
    ).merged({
      workspaceId: set.workspaceId,
      repository: Repository.of('acme/abandoned'),
      within: [],
      since: null,
      until: null,
      max: 50,
    });

    expect(found.map((each) => each.decisions.map((one) => one.title))).toEqual(
      [['Merged']],
    );
  });

  it('does not discard a set that changed since it was read', async () => {
    const set = opened();
    await sets.add(set);
    await sets.save(recorded(set, FIRST, [decided()]));

    await expect(sets.remove(set)).rejects.toThrow(
      DecisionSetVersionConflictError,
    );
  });

  it('stores who disputed a decision, and keeps it when a later run records more', async () => {
    const set = opened();
    await sets.add(set);
    await sets.save(
      recorded(set, FIRST, [decided(), decided({ title: 'Second' })]),
    );

    const read = await sets.forTask(set.taskId);
    const second = read?.decisions[1];
    if (!read || !second) throw new Error('not stored');
    await sets.save(
      read.dispute({
        id: DecisionDisputeId.of('dispute_9'),
        decisionId: second.id,
        path: FilePath.of('api/src/uploads.ts'),
        by: UserId.of('user_maya'),
        reason: 'The client retries twice already.',
        now: NOW,
      }),
    );

    const disputed = await sets.forTask(set.taskId);
    expect(
      disputed?.decisions[1]?.disputes.map((each) => [
        each.by.value,
        each.reason,
      ]),
    ).toEqual([['user_maya', 'The client retries twice already.']]);
    expect(
      (
        await new DrizzleDecisionReader(new DrizzleContext(database.db)).ofTask(
          set.taskId,
        )
      )?.decisions.find((each) => each.id === second.id.value)?.disputes,
    ).toMatchObject([
      {
        path: 'api/src/uploads.ts',
        by: 'user_maya',
        reason: 'The client retries twice already.',
      },
    ]);

    if (!disputed) throw new Error('not stored');
    await sets.save(recorded(disputed, SECOND, [decided({ title: 'Third' })]));

    expect(
      (await sets.forTask(set.taskId))?.decisions.flatMap((each) =>
        each.disputes.map((dispute) => dispute.reason),
      ),
    ).toEqual(['The client retries twice already.']);
  });

  it('leaves out a stored path that names nothing, and a dispute on one', async () => {
    const set = opened();
    await sets.add(recorded(set, FIRST, [decided()]));
    const read = await sets.forTask(set.taskId);
    const only = read?.decisions[0];
    if (!read || !only) throw new Error('not stored');
    await sets.save(
      read.dispute({
        id: DecisionDisputeId.of(`dispute_of_${set.id.value}`),
        decisionId: only.id,
        path: FilePath.of('api/src/uploads.ts'),
        by: UserId.of('user_maya'),
        reason: 'The client retries twice already.',
        now: NOW,
      }),
    );
    await database.db
      .update(decision)
      .set({ paths: [' /', 'api/src/uploads.ts'] })
      .where(eq(decision.id, only.id.value));
    await database.db
      .update(decisionDispute)
      .set({ path: ' /' })
      .where(eq(decisionDispute.decisionId, only.id.value));

    const found = await new DrizzleDecisionReader(
      new DrizzleContext(database.db),
    ).ofTask(set.taskId);
    if (!found) throw new Error('not stored');

    expect(found.decisions).toMatchObject([
      { paths: ['api/src/uploads.ts'], disputes: [] },
    ]);
    expect(
      DecisionsComment.of(
        found,
        Repository.of('acme/api'),
        'https://spotlight',
      ),
    ).toContain('`src/uploads.ts`');
  });

  it('reads a task’s decisions deviations and limitations first', async () => {
    const set = opened();
    await sets.add(set);
    await sets.save(
      recorded(set, FIRST, [
        decided({ title: 'Simple over fast' }),
        decided({ kind: 'limitation', title: 'Retries only once' }),
        decided({ kind: 'deviation', title: 'Skipped the banner' }),
      ]),
    );

    const found = await new DrizzleDecisionReader(
      new DrizzleContext(database.db),
    ).ofTask(set.taskId);

    expect(found?.decisions.map((each) => each.runId)).toEqual([
      'run_1',
      'run_1',
      'run_1',
    ]);
    expect(found?.decisions.map((each) => each.title)).toEqual([
      'Skipped the banner',
      'Retries only once',
      'Simple over fast',
    ]);
  });
});

describe('reading the decisions that shipped', () => {
  const WORKSPACE = WorkspaceId.of('ws_shipped');
  const reader = () =>
    new DrizzleDecisionReader(new DrizzleContext(database.db));

  const shipped = async (
    repository: string,
    at: string,
    decisions: ProposedDecision[],
  ) => {
    next += 1;
    const set = DecisionSet.open({
      id: DecisionSetId.of(`shipped_${next}`),
      taskId: TaskId.of(`shipped_task_${next}`),
      workspaceId: WORKSPACE,
    });
    const mergedAt = new Date(at);
    await sets.add(set);
    await sets.save(
      recorded(set, FIRST, decisions, mergedAt).merge(
        pullIn(repository),
        merge(repository, mergedAt),
      ),
    );
    return set;
  };

  beforeAll(async () => {
    await shipped('acme/api', '2026-09-10T00:00:00Z', [
      decided({
        title: 'Retries only once',
        kind: 'limitation',
        paths: ['api/src/uploads/retry.ts'],
      }),
      decided({
        title: 'Keeps the old client',
        paths: ['api/src/client.ts'],
      }),
    ]);
    await shipped('acme/api', '2026-09-20T00:00:00Z', [
      decided({
        title: 'Uploads skip the cache',
        paths: ['api/src/uploads_cache.ts'],
      }),
    ]);
    await shipped('acme/web', '2026-09-15T00:00:00Z', [
      decided({ title: 'Polls every second', paths: ['web/src/poll.ts'] }),
    ]);
    const proposed = opened();
    await sets.add(proposed);
  });

  const titles = (
    found: Awaited<ReturnType<DrizzleDecisionReader['merged']>>,
  ) => found.map((each) => each.decisions.map((d) => d.title));

  it('lists the merged decisions of a repository, newest merge first', async () => {
    const found = await reader().merged({
      workspaceId: WORKSPACE,
      repository: Repository.of('acme/api'),
      within: [],
      since: null,
      until: null,
      max: 50,
    });

    expect(titles(found)).toEqual([
      ['Uploads skip the cache'],
      ['Retries only once', 'Keeps the old client'],
    ]);
  });

  it('keeps only the decisions bearing on a directory, never a lookalike name', async () => {
    const found = await reader().merged({
      workspaceId: WORKSPACE,
      repository: Repository.of('acme/api'),
      within: [WorkingCopyPath.of('api/src/uploads')],
      since: null,
      until: null,
      max: 50,
    });

    expect(titles(found)).toEqual([['Retries only once']]);
  });

  it('keeps only what merged within the window', async () => {
    const found = await reader().merged({
      workspaceId: WORKSPACE,
      repository: null,
      within: [],
      since: new Date('2026-09-12T00:00:00Z'),
      until: new Date('2026-09-16T00:00:00Z'),
      max: 50,
    });

    expect(titles(found)).toEqual([['Polls every second']]);
    expect(found[0]?.repository).toBe('acme/web');
  });
});

describe('reading the decisions of a task with a pull request in each repository', () => {
  const WORKSPACE = WorkspaceId.of('ws_two_repositories');
  const reader = () =>
    new DrizzleDecisionReader(new DrizzleContext(database.db));
  const seek = (repository: string | null) =>
    reader().merged({
      workspaceId: WORKSPACE,
      repository: nonEmpty(repository) ? Repository.of(repository) : null,
      within: [],
      since: null,
      until: null,
      max: 50,
    });
  const summary = (
    found: Awaited<ReturnType<DrizzleDecisionReader['merged']>>,
  ) =>
    found.map((each) => [
      each.repository,
      each.commit,
      each.decisions.map((d) => d.title),
    ]);

  let set: DecisionSet;

  beforeAll(async () => {
    set = DecisionSet.open({
      id: DecisionSetId.of('two_repositories'),
      taskId: TaskId.of('two_repositories_task'),
      workspaceId: WORKSPACE,
    });
    await sets.add(set);
    await sets.save(
      recorded(set, FIRST, [
        decided({ title: 'Retries uploads', paths: ['api/src/uploads.ts'] }),
        decided({ title: 'Polls every second', paths: ['web/src/poll.ts'] }),
      ]).merge(
        pullIn('acme/api'),
        merge('acme/api', new Date('2026-09-22T00:00:00Z')),
      ),
    );
  });

  it('keeps the decisions on the other repository’s files unmerged until it merges', async () => {
    expect(summary(await seek('acme/api'))).toEqual([
      ['acme/api', 'a'.repeat(40), ['Retries uploads']],
    ]);
    expect(await seek('acme/web')).toEqual([]);
  });

  it('stores a merge for each repository, and attributes each decision to its own', async () => {
    const read = await sets.forTask(set.taskId);
    if (!read) throw new Error('not stored');
    await sets.save(
      read.merge(
        pullIn('acme/web'),
        DecisionMerge.of({
          repository: Repository.of('acme/web'),
          commit: 'b'.repeat(40),
          at: new Date('2026-09-23T00:00:00Z'),
        }),
      ),
    );

    const stored = await sets.forTask(set.taskId);
    expect(stored?.status.merges.map((each) => each.repository.value)).toEqual([
      'acme/api',
      'acme/web',
    ]);
    expect(summary(await seek('acme/web'))).toEqual([
      ['acme/web', 'b'.repeat(40), ['Polls every second']],
    ]);
    expect(summary(await seek(null))).toEqual([
      ['acme/web', 'b'.repeat(40), ['Polls every second']],
      ['acme/api', 'a'.repeat(40), ['Retries uploads']],
    ]);
    expect(
      (await reader().ofTask(set.taskId))?.merges.map(
        (each) => each.repository,
      ),
    ).toEqual(['acme/api', 'acme/web']);
  });
});
