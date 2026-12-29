import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import {
  FollowPullRequests,
  type ClosedPullRequest,
} from '@change-review/application/services/follow-pull-requests.service';
import { DecisionSet } from '@change-review/domain/aggregates/decision-set.aggregate';
import { Decision } from '@change-review/domain/entities/decision.entity';
import type { DecisionSetRepository } from '@change-review/domain/repositories/decision-set.repository';
import { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-21T10:00:00Z');

const CLOSED_AT = new Date('2026-09-21T09:30:00Z');
const TASK = TaskId.of('task_1');
const RUN = RunId.of('run_1');
const WORKSPACE = WorkspaceId.of('ws_1');

const MERGED: ClosedPullRequest = {
  workspaceId: WORKSPACE,
  pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
  repository: Repository.of('acme/api'),
  merge: { commit: 'c'.repeat(40) },
  closedAt: CLOSED_AT,
  stateAt: null,
};

const DOCS_PULL = PullRequestUrl.of('https://github.com/acme/docs/pull/3');

const decided = (paths: readonly string[] = ['api/src/uploads.ts']) =>
  DecisionSet.open({
    id: DecisionSetId.of('set_1'),
    taskId: TASK,
    workspaceId: WORKSPACE,
  }).recordFromRun(
    RUN,
    paths.map((path, at) =>
      Decision.of(
        DecisionId.of(`decision_${at + 1}`),
        RUN,
        {
          kind: 'limitation',
          title: `Retries only once in ${path}`,
          why: 'Backoff is not in the client yet.',
          alternatives: [],
          paths: [path],
        },
        new Date(Date.UTC(2026, 8, 1)),
      ),
    ),
  );

const applying = (
  over: {
    task?: Partial<ReviewedTask> | null;
    stored?: DecisionSet | null;
  } = {},
) => {
  let stored: DecisionSet | null =
    over.stored === undefined ? decided() : over.stored;

  const work = partial<WorkPort>({
    taskWithPullRequest: async (): Promise<ReviewedTask | null> =>
      over.task === null
        ? null
        : {
            id: TASK,
            workspaceId: WORKSPACE,
            teamId: null,
            pullRequests: [MERGED.pullRequest],
            openPullRequests: [MERGED.pullRequest],
            reviewedPullRequest: null,
            reviewing: false,
            currentRunId: null,
            working: false,
            ...over.task,
          },
  });

  const sets = partial<DecisionSetRepository>({
    forTask: async () => stored,
    add: async (set: DecisionSet) => {
      if (stored) throw new Error('stored already');
      stored = set;
    },
    save: async (set: DecisionSet) => {
      if (!stored) throw new Error('not stored');
      stored = set;
    },
    remove: async () => {
      stored = null;
    },
  });

  const service = new FollowPullRequests(
    work,
    sets,
    { inTransaction: <T>(work: () => Promise<T>) => work() },
    { generate: () => 'set_1' },
    { now: () => NOW, sleep: async () => {} },
  );

  return {
    service,
    stored: () => stored,
    // A run records a decision on the API then, as its handler does.
    record: (at: Date) => {
      stored = (
        stored ??
        DecisionSet.open({
          id: DecisionSetId.of('set_run'),
          taskId: TASK,
          workspaceId: WORKSPACE,
        })
      ).recordFromRun(RUN, [
        Decision.of(
          DecisionId.of('decision_run'),
          RUN,
          {
            kind: 'limitation',
            title: 'Retries only once',
            why: 'Backoff is not in the client yet.',
            alternatives: [],
            paths: ['api/src/uploads.ts'],
          },
          at,
        ),
      ]);
    },
  };
};

describe('applying a pull request close to the decisions of its task', () => {
  it('merges them with the pull request', async () => {
    const { service, stored } = applying();

    await service.closed(MERGED);

    expect(stored()?.status.isMerged).toBe(true);
    expect(stored()?.status.merges[0]?.commit.value).toBe('c'.repeat(40));
    expect(stored()?.status.merges[0]?.at).toEqual(CLOSED_AT);
    expect(stored()?.status.merges[0]?.repository.value).toBe('acme/api');
    expect(stored()?.decisions).toHaveLength(1);
  });

  it('withdraws them when it closes unmerged', async () => {
    const { service, stored } = applying();

    await service.closed({ ...MERGED, merge: null });

    expect(stored()?.decisions).toEqual([]);
  });

  it('keeps them when a pull request of another repository closes unmerged', async () => {
    const { service, stored } = applying({
      task: {
        pullRequests: [MERGED.pullRequest, DOCS_PULL],
        openPullRequests: [MERGED.pullRequest, DOCS_PULL],
      },
    });

    await service.closed({
      ...MERGED,
      pullRequest: DOCS_PULL,
      repository: Repository.of('acme/docs'),
      merge: null,
    });

    expect(stored()?.decisions).toHaveLength(1);
  });

  it('withdraws only the decisions of the repository whose pull request closed unmerged first', async () => {
    const { service, stored } = applying({
      stored: decided(['api/src/uploads.ts', 'docs/guide.md']),
      task: {
        pullRequests: [MERGED.pullRequest, DOCS_PULL],
        openPullRequests: [MERGED.pullRequest, DOCS_PULL],
      },
    });

    await service.closed({ ...MERGED, merge: null });

    expect(
      stored()?.decisions.map((each) => each.paths.map((path) => path.value)),
    ).toEqual([['docs/guide.md']]);
  });

  it('withdraws them when the last open pull request of the task closes unmerged', async () => {
    const { service, stored } = applying({
      stored: decided(['api/src/uploads.ts', 'docs/guide.md']),
      task: {
        pullRequests: [MERGED.pullRequest, DOCS_PULL],
        openPullRequests: [DOCS_PULL],
      },
    });

    await service.closed({
      ...MERGED,
      pullRequest: DOCS_PULL,
      repository: Repository.of('acme/docs'),
      merge: null,
    });

    expect(stored()?.decisions).toEqual([]);
  });

  it('keeps them when the close of a pull request comes after another was opened in its repository', async () => {
    const next = PullRequestUrl.of('https://github.com/acme/api/pull/8');
    const { service, stored } = applying({
      task: {
        pullRequests: [MERGED.pullRequest, next],
        openPullRequests: [next],
      },
    });

    await service.closed({ ...MERGED, merge: null });

    expect(stored()?.decisions).toHaveLength(1);
  });

  it('keeps them after they merge, whatever closes later', async () => {
    const { service, stored } = applying();

    await service.closed(MERGED);
    await service.closed({ ...MERGED, merge: null });

    expect(stored()?.status.isMerged).toBe(true);
  });

  it('records the merge of each repository of the task', async () => {
    const WEB_PULL = PullRequestUrl.of('https://github.com/acme/web/pull/4');
    const { service, stored } = applying({
      task: {
        pullRequests: [MERGED.pullRequest, WEB_PULL],
        openPullRequests: [MERGED.pullRequest, WEB_PULL],
      },
    });

    await service.closed(MERGED);
    await service.closed({
      ...MERGED,
      pullRequest: WEB_PULL,
      repository: Repository.of('acme/web'),
      merge: { commit: 'd'.repeat(40) },
    });

    expect(
      stored()?.status.merges.map((each) => [
        each.repository.value,
        each.commit.value,
      ]),
    ).toEqual([
      ['acme/api', 'c'.repeat(40)],
      ['acme/web', 'd'.repeat(40)],
    ]);
    expect(stored()?.mergedIn(Repository.of('acme/web'))).toEqual([]);
    expect(stored()?.mergedIn(Repository.of('acme/api'))).toHaveLength(1);
  });

  it('leaves decisions alone for a pull request Spotlight only reviews', async () => {
    const { service, stored } = applying({ task: { reviewing: true } });

    await service.closed({ ...MERGED, merge: null });

    expect(stored()?.status.isMerged).toBe(false);
    expect(stored()?.decisions).toHaveLength(1);
  });

  it('does nothing for a pull request that no task has', async () => {
    const { service, stored } = applying({ task: null });

    await service.closed(MERGED);

    expect(stored()?.status.isMerged).toBe(false);
  });

  it('shows them again when the pull request reopens', async () => {
    const { service, stored } = applying();
    const before = stored()?.decisions;

    await service.closed({ ...MERGED, merge: null });
    await service.reopened({
      workspaceId: MERGED.workspaceId,
      pullRequest: MERGED.pullRequest,
      reopenedAt: null,
      stateAt: null,
    });

    expect(stored()?.decisions).toEqual(before);
    expect(before).toHaveLength(1);
  });

  it('follows the place the GitHub context gives a close and a reopening in the same second', async () => {
    const place = (ms: number) => new Date(CLOSED_AT.getTime() + ms);
    const { service, stored } = applying();
    const closed = { ...MERGED, merge: null, stateAt: place(3) };
    const reopened = (ms: number) =>
      service.reopened({
        workspaceId: WORKSPACE,
        pullRequest: MERGED.pullRequest,
        reopenedAt: CLOSED_AT,
        stateAt: place(ms),
      });

    await service.closed(closed);
    await reopened(2);
    expect(stored()?.decisions).toEqual([]);

    await reopened(4);
    await service.closed(closed);
    expect(stored()?.decisions).toHaveLength(1);
  });

  it('takes the place of a close that GitHub gave no time for its time, before the clock', async () => {
    const { service, stored } = applying();

    await service.closed({
      ...MERGED,
      merge: null,
      closedAt: null,
      stateAt: CLOSED_AT,
    });

    expect(stored()?.pullRequests).toMatchObject([
      { closedAt: CLOSED_AT, stateAt: CLOSED_AT },
    ]);
  });

  describe('of a task that has no decisions yet', () => {
    const NEXT = PullRequestUrl.of('https://github.com/acme/api/pull/8');
    const later = (minutes: number) =>
      new Date(CLOSED_AT.getTime() + minutes * 60_000);
    const undecided = () =>
      applying({
        stored: null,
        task: {
          pullRequests: [MERGED.pullRequest, NEXT],
          openPullRequests: [NEXT],
        },
      });
    const FIRST_CLOSE = { ...MERGED, merge: null };
    const NEXT_CLOSE = {
      ...FIRST_CLOSE,
      pullRequest: NEXT,
      closedAt: later(2),
    };

    it('neither brings back nor merges what was decided for the next pull request', async () => {
      const { service, stored, record } = undecided();

      await service.closed(FIRST_CLOSE);
      record(later(1));
      await service.closed(NEXT_CLOSE);
      expect(stored()?.decisions).toEqual([]);

      await service.reopened({
        workspaceId: WORKSPACE,
        pullRequest: MERGED.pullRequest,
        reopenedAt: later(3),
        stateAt: null,
      });
      expect(stored()?.decisions).toEqual([]);

      await service.closed({ ...MERGED, closedAt: later(4) });
      expect(stored()?.mergedIn(MERGED.repository)).toEqual([]);
    });

    it('keeps a reopening it heard before the close it followed', async () => {
      const { service, stored } = undecided();

      await service.reopened({
        workspaceId: WORKSPACE,
        pullRequest: MERGED.pullRequest,
        reopenedAt: later(1),
        stateAt: null,
      });
      await service.closed(FIRST_CLOSE);

      expect(stored()?.pullRequests.map((each) => each.open)).toEqual([true]);
    });

    it('opens no decisions for a pull request Spotlight only reviews', async () => {
      const { service, stored } = applying({
        stored: null,
        task: { reviewing: true },
      });

      await service.closed(FIRST_CLOSE);

      expect(stored()).toBeNull();
    });
  });
});
