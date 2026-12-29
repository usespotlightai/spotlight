import { PostChangeStackComment } from '@change-review/application/services/post-change-stack-comment.service';
import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import type { StackFailure } from '@change-review/domain/value-objects/stack-progress.vo';
import { MarkdownCommentBodies } from '@change-review/infrastructure/rendering/markdown-comment-bodies';
import type { StickyComment } from '@github/application/ports/pull-request-comments.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-16T10:00:00Z');

const ready = (repository: string | null = null, run = 'run-1') =>
  ChangeStack.startGeneration({
    id: ChangeStackId.of(`stack-${repository ?? 'only'}`),
    origin: StackOrigin.run(RunId.of(run)),
    taskId: null,
    teamOfRun: TeamId.of('team_1'),
    trial: false,
    checkouts: 1,
    workspaceId: WorkspaceId.of('workspace-1'),
    owner: 'acme',
    repository,
    base: null,
    request: null,
    diff: Diff.of([
      {
        path: 'a.ts',
        previousPath: null,
        status: 'modified',
        binary: false,
        hunks: [
          {
            id: HunkId.of('h1'),
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 1,
            patch: '@@ -1 +1 @@\n-a\n+b',
          },
        ],
      },
    ]),
    facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
    now: NOW,
  }).propose(
    [
      {
        kind: 'change',
        title: 'Labels',
        intent: 'Labels',
        layers: [
          {
            title: 'Add labels',
            summary: 'Labels',
            dependsOn: [],
            hunks: [{ hunk: HunkId.of('h1') }],
            notes: [{ path: 'a.ts', note: 'Adds labels' }],
            questions: [],
          },
        ],
      },
    ],
    NOW,
  );

const unreachable = async (): Promise<never> => {
  throw new Error('unreachable');
};

const posting = (
  over: {
    pullRequest?: string | null;
    pullRequests?: readonly string[];
    stacks?: readonly {
      repository: string | null;
      run: string;
      failure?: StackFailure;
      generating?: boolean;
    }[];
    /** Runs while the comment is being written. */
    writing?: () => void;
    failing?: 'run' | 'task' | 'connection' | 'upsert';
    trial?: boolean;
  } = {},
) => {
  const upserted: StickyComment[] = [];
  const pullRequest =
    over.pullRequest === undefined
      ? 'https://github.com/acme/widgets/pull/66'
      : over.pullRequest;
  const pullRequests =
    over.pullRequests ?? (nonEmpty(pullRequest) ? [pullRequest] : []);

  const poster = new PostChangeStackComment(
    {
      latestForTask: async () => null,
      publicOfRun: async () => [],
      publicOfTask: async () => [],
      latestPerRepository: async () =>
        (over.stacks ?? [{ repository: null, run: 'run-1' }]).map((each) => {
          const stack = ready(each.repository, each.run);

          return {
            id: stack.id.value,
            runId: each.run,
            repository: stack.repository?.value ?? null,
            state:
              each.generating === true
                ? 'generating'
                : each.failure
                  ? 'failed'
                  : stack.state,
            failure: each.failure ?? null,
            cohorts: stack.cohorts,
            check: null,
            added: 0,
            removed: 0,
          };
        }),
      ofId: async () => null,
      ofRun: async () => [],
      ofTask: async () => [],
      visibilityOf: async () => null,
      repositoryOf: async () => null,
      answerOf: async () => null,
    },
    {
      slugOf: async () => 'acme',
      idOf: async () => null,
      mayView: async () => true,
    },
    {
      run: async () => {
        if (over.failing === 'run') {
          return unreachable();
        }

        return {
          id: RunId.of('run-1'),
          workspaceId: WorkspaceId.of('workspace-1'),
          taskId: TaskId.of('task-1'),
          checking: null,
          working: true,
          attempt: 1,
          orderedAt: null,
          decisions: false,
          trial: over.trial ?? false,
          isolated: over.trial ?? false,
          checkouts: 1,
          placement: RunnerPlacement.anywhere(),
        };
      },
      commitsOfTurn: async () => null,
      teamOfRun: async () => null,
      repositoriesOfRun: async () => [],
      task: async () => {
        if (over.failing === 'task') {
          return unreachable();
        }

        return {
          id: TaskId.of('task-1'),
          workspaceId: WorkspaceId.of('workspace-1'),
          teamId: TeamId.of('team-1'),
          pullRequests: pullRequests.map((each) => PullRequestUrl.of(each)),
          openPullRequests: [],
          reviewedPullRequest: null,
          reviewing: false,
          currentRunId: null,
          working: false,
        };
      },
      taskWithPullRequest: async () => null,
    },
    {
      isConnected: async () =>
        over.failing === 'connection' ? unreachable() : true,
    },
    {
      upsert: async (comment) => {
        if (over.failing === 'upsert') {
          await unreachable();
        }
        over.writing?.();
        upserted.push(comment);
      },
      delete: unreachable,
    },
    { now: () => NOW, sleep: async () => {} },
    {
      changeStackOf: ({ taskId, repository }) =>
        `https://app.example/tasks/${taskId.value}/changes${nonEmpty(repository) ? `?repository=${repository}` : ''}`,
      decisionsOf: ({ taskId }) =>
        `https://app.example/tasks/${taskId.value}#decisions`,
    },
    new MarkdownCommentBodies(),
  );

  return { poster, upserted };
};

describe('PostChangeStackComment', () => {
  it('keeps one comment on the task’s pull request that links its newest stack', async () => {
    const { poster, upserted } = posting();

    await poster.ofRun(RunId.of('run-1'));

    expect(upserted).toHaveLength(1);
    expect(upserted[0]?.repository.name).toBe('widgets');
    expect(upserted[0]?.body).toContain(
      'https://app.example/tasks/task-1/changes',
    );
  });

  it('comments on the pull request of each stack’s repository', async () => {
    const { poster, upserted } = posting({
      pullRequests: [
        'https://github.com/acme/widgets/pull/66',
        'https://github.com/acme/Docs/pull/7',
      ],
      stacks: [
        { repository: 'docs', run: 'run-2' },
        { repository: 'widgets', run: 'run-1' },
      ],
    });

    await poster.ofTask(TaskId.of('task-1'));

    expect(upserted.map((each) => [each.pullRequest.value, each.body])).toEqual(
      [
        [
          'https://github.com/acme/widgets/pull/66',
          expect.stringContaining(
            'https://app.example/tasks/task-1/changes?repository=widgets',
          ),
        ],
        [
          'https://github.com/acme/Docs/pull/7',
          expect.stringContaining(
            'https://app.example/tasks/task-1/changes?repository=docs',
          ),
        ],
      ],
    );
  });

  it('puts a stack of a repository with no pull request of its own on the task’s first one only when that one has none', async () => {
    const { poster, upserted } = posting({
      pullRequests: [
        'https://github.com/acme/widgets/pull/66',
        'https://github.com/acme/docs/pull/7',
      ],
      stacks: [
        { repository: 'infra', run: 'run-3' },
        { repository: 'widgets', run: 'run-1' },
      ],
    });

    await poster.ofTask(TaskId.of('task-1'));

    expect(upserted.map((each) => each.pullRequest.value)).toEqual([
      'https://github.com/acme/widgets/pull/66',
    ]);
    expect(upserted[0]?.body).toContain(
      'https://app.example/tasks/task-1/changes?repository=widgets',
    );
  });

  it.each(['not-generated', 'broke-rules', 'insufficient-credits'] as const)(
    'says that the newest stack failed, and not that it was %s',
    async (failure) => {
      const { poster, upserted } = posting({
        stacks: [{ repository: 'widgets', run: 'run-2', failure }],
      });

      await poster.ofTask(TaskId.of('task-1'));

      expect(upserted.map((each) => each.body)).toEqual([
        '### Change stack\n\nSpotlight couldn’t generate the change stack for this pull request. Team members can try again: **[open the change stack in Spotlight](https://app.example/tasks/task-1/changes?repository=widgets)**',
      ]);
    },
  );

  it('says that the newest change is too large, and offers no other try', async () => {
    const { poster, upserted } = posting({
      stacks: [{ repository: 'widgets', run: 'run-2', failure: 'too-large' }],
    });

    await poster.ofTask(TaskId.of('task-1'));

    expect(upserted).toHaveLength(1);
    expect(upserted[0]?.body).toContain('too large');
    expect(upserted[0]?.body).not.toContain('again');
  });

  it('keeps what is there while the newest stack generates', async () => {
    const { poster, upserted } = posting({
      stacks: [{ repository: 'widgets', run: 'run-2', generating: true }],
    });

    await poster.ofTask(TaskId.of('task-1'));

    expect(upserted).toEqual([]);
  });

  it('never comments for a trial, whatever its run says of a task', async () => {
    const { poster, upserted } = posting({ trial: true });

    await poster.ofRun(RunId.of('run-1'));

    expect(upserted).toEqual([]);
  });

  it('says nothing while the task has no pull request', async () => {
    const { poster, upserted } = posting({ pullRequest: null });

    await poster.ofTask(TaskId.of('task-1'));

    expect(upserted).toEqual([]);
  });

  it('lets a failure to call Work or GitHub surface, so the delivery is tried again', async () => {
    for (const failing of ['run', 'task', 'connection', 'upsert'] as const) {
      const { poster } = posting({ failing });

      await expect(poster.ofRun(RunId.of('run-1'))).rejects.toThrow(
        'unreachable',
      );
    }
  });

  it('writes again when the stack changed while it wrote, so an older text never stays', async () => {
    const stacks: { repository: string | null; run: string }[] = [
      { repository: null, run: 'run-1' },
    ];
    const { poster, upserted } = posting({
      stacks,
      writing: () => {
        stacks.splice(0, 1, { repository: 'widgets', run: 'run-2' });
      },
    });

    await poster.ofTask(TaskId.of('task-1'));

    expect(upserted).toHaveLength(2);
    expect(upserted[1]?.body).toContain('?repository=widgets');
  });
});
