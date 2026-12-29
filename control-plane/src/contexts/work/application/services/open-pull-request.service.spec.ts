import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import type {
  OpenedPullRequestDto,
  PullRequestPort,
} from '@github/application/ports/pull-request.port';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  BeforeHookEvent,
  HookDecision,
} from '@work/application/ports/lifecycle-hooks.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import { openingsInMemory } from '@work/application/services/later-push-hook.fake-spec';
import { OpenPullRequest } from '@work/application/services/open-pull-request.service';
import { PullRequestOpeningHook } from '@work/application/services/pull-request-opening-hook';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { NoRepositoryError } from '@work/domain/exceptions/no-repository.error';
import { PullRequestHookDeniedError } from '@work/domain/exceptions/pull-request-hook-denied.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  lineMapOf,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { LineRepositories } from '@work/domain/value-objects/line-repositories.vo';
import { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import type { RepositoryName } from '@work/domain/value-objects/repository-name.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-08-31T09:00:00.000Z');

type NewestPullRequest = NonNullable<
  Awaited<ReturnType<PullRequestPort['newestFromBranch']>>
>;

const RUN = RunId.of('run_1');

const delivery = (workspaceId = 'ws_1', backlogId = 'station_1') =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of(workspaceId),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of('station_0'),
        key: StationKey.of('inbox'),
        name: StationName.of('Inbox'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of(backlogId),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 1,
        color: '#a3a8b0',
        kind: 'work',
        harness: HarnessId.of('dev'),
      }),
      stationOf({
        id: StationId.of('station_completed'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 2,
        color: '#a3a8b0',
        kind: 'completed',
      }),
    ],
  });

const task = () => {
  const added = Task.add({
    line: delivery(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.between(null, null),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  }).assignRun(RUN, delivery());
  added.pullEvents();

  return added;
};

const lineWorking = (repositories: readonly string[]): LineMap => {
  const repositoriesOfLine = LineRepositories.of(
    repositories.map((each) => repositoryOf(Repository.of(each))),
    null,
  );

  return partial<LineMap>({
    opening: (name: RepositoryName | null) => repositoriesOfLine.opening(name),
    stationAt: () => null,
  });
};

const requested = (
  repository: string | null = null,
  body: string | null = '',
) => ({
  title: PullRequestTitle.of('Fix the queue'),
  body,
  repository,
});

const opening = (
  over: {
    connected?: boolean;
    repositories?: readonly string[];
    markedTask?: Task;
    meanwhile?: (task: Task) => Task;
    decision?: HookDecision;
    viewed?: boolean;
    listening?: boolean;
    comparedInFull?: boolean;
    limitedUntil?: Date;
    newest?: NewestPullRequest | null | 'unreachable';
  } = {},
) => {
  const holds = new Map<string, PullRequestOpeningHold>();
  const warned: string[] = [];
  const stations: string[] = [];
  const saved: Task[] = [];
  const hookCalls: BeforeHookEvent[] = [];
  const compared: unknown[][] = [];
  const listened: [string, string][] = [];
  let stored: Task | null = null;
  let asked = 0;
  const opened: Parameters<PullRequestPort['open']>[0][] = [];
  const edited: Parameters<PullRequestPort['edit']>[0][] = [];

  const pullRequests = partial<PullRequestPort>({
    open: async (request: Parameters<PullRequestPort['open']>[0]) => {
      if (over.connected === false) {
        throw new NoGitHubInstallationError();
      }
      if (over.limitedUntil) {
        throw new UpstreamLimitError(
          'GitHub would not open the pull request',
          over.limitedUntil,
          403,
        );
      }
      opened.push(request);
      if (stored && over.meanwhile) {
        stored = over.meanwhile(stored);
      }
      return partial<OpenedPullRequestDto>({
        url: 'https://github.com/acme/widgets/pull/7',
      });
    },
    edit: async (request: Parameters<PullRequestPort['edit']>[0]) => {
      edited.push(request);
    },
    newestFromBranch: async () => {
      asked += 1;
      if (over.newest === 'unreachable') {
        throw new GitHubUnansweredError('GET /pulls', new Error('timeout'));
      }
      return over.newest ?? null;
    },
    changedOn: async (...on: unknown[]) => {
      compared.push(on);
      return {
        paths: ['db/migrations/0042_add_index.sql', 'src/queue.ts'],
        complete: over.comparedInFull ?? true,
      };
    },
  });
  const tasks = partial<TaskRepository>({
    find: async () => stored,
    findByCorrelation: async () => (over.markedTask ? [over.markedTask] : []),
    owningPullRequest: async () => null,
    reviewingPullRequest: async () => null,
    reviewsOf: async () => [],
    holdingMark: async () => [],
    save: async (each: Task) => {
      saved.push(each);
    },
  });
  const line = lineWorking(over.repositories ?? ['acme/widgets']);
  const openings = openingsInMemory();
  // The openings that hold pushes each time GitHub is asked what changed.
  const held: string[][] = [];
  const service = new OpenPullRequest(
    tasks,
    partial<LineMapsPort>({
      findByStation: async (station: StationId) => {
        stations.push(station.value);
        return line;
      },
    }),
    pullRequests,
    { inTransaction: (work) => work() } satisfies TransactionPort,
    new PullRequestOpeningHook(
      partial<TaskViewsPort>({
        of: async (taskId: string, runId: string | null) =>
          over.viewed === false
            ? null
            : partial<TaskViewDto>({ taskId, runId, teamId: 'team_1' }),
      }),
      {
        listens: async (teamId, on) => {
          listened.push([teamId, on]);
          return over.listening ?? true;
        },
        before: async (_task, event) => {
          hookCalls.push(event);
          return over.decision ?? { kind: 'allowed' };
        },
        revisionOf: async () => null,
        beforePush: async () => ({ denial: null, afterFailure: false }),
        beforeRunStart: async () => ({ kind: 'allowed', sections: [] }),
        beforeReplayStart: async () => ({
          kind: 'allowed',
          sections: [],
          skipped: [],
        }),
        after: async () => {},
      },
      partial<PullRequestPort>({
        changedOn: async (...on) => {
          held.push(
            [...openings.marks.values()].map((each) =>
              [each.workspaceId, each.repository, each.branch]
                .map(({ value }) => value)
                .join(' '),
            ),
          );
          return pullRequests.changedOn(...on);
        },
      }),
      openings,
      { generate: () => 'opening_1' },
      { now: () => NOW, sleep: async () => {} },
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    ),
    { now: () => NOW, sleep: async () => {} },
    {
      hold: async (hold) => {
        holds.set(`${hold.taskId.value}:${hold.repository.value}`, hold);
      },
      due: async () => [...holds.values()],
      release: async (taskId, repository) => {
        holds.delete(`${taskId.value}:${repository.value}`);
      },
    },
    {
      debug: () => {},
      info: () => {},
      warn: (_fields, message) => {
        warned.push(message);
      },
      error: () => {},
    },
  );
  const attempt = (task: Task, input = requested(), runId = RUN) => {
    stored = task;
    return service.open(
      { runId, taskId: task.id, stationId: task.stationId },
      input,
    );
  };

  return {
    open: async (task: Task, input = requested(), runId = RUN) => {
      const answered = await attempt(task, input, runId);

      if ('heldUntil' in answered) {
        throw new Error('GitHub’s API limit held the pull request');
      }
      return answered;
    },
    attempt,
    reconcile: (task: Task, startedAt = NOW) => {
      stored = task;
      return service.reconcile(
        { runId: RUN, taskId: task.id, stationId: task.stationId },
        { title: PullRequestTitle.of('Fix the queue'), repository: null },
        startedAt,
      );
    },
    openHeld: (task: Task | null, hold: PullRequestOpeningHold) => {
      stored = task;
      return service.openHeld(hold);
    },
    stored: () => stored,
    asked: () => asked,
    holds,
    warned,
    stations,
    opened,
    edited,
    saved,
    hookCalls,
    compared,
    listened,
    openings,
    held,
  };
};

describe('OpenPullRequest', () => {
  it('opens one against the line’s only repository, for the task’s branch', async () => {
    const { open, opened } = opening();

    const answered = await open(task(), requested(null, 'why'));

    expect(answered.url).toBe('https://github.com/acme/widgets/pull/7');
    expect(opened).toEqual([
      {
        workspaceId: WorkspaceId.of('ws_1'),
        repository: Repository.of('acme/widgets'),
        branch: 'fix/fix-the-queue-task_1',
        base: null,
        title: 'Fix the queue',
        body: 'why',
      },
    ]);
  });

  it('opens against the repository the agent names where the line works several', async () => {
    const { open, opened } = opening({
      repositories: ['acme/api', 'acme/web'],
    });

    await open(task(), requested('web'));

    expect(opened[0]?.repository).toEqual(Repository.of('acme/web'));
  });

  it('rejects where several are worked and the agent named none', async () => {
    const { open, opened } = opening({
      repositories: ['acme/api', 'acme/web'],
    });

    await expect(open(task())).rejects.toThrow(/Choose one/);
    expect(opened).toEqual([]);
  });

  it('rejects a repository the line does not work', async () => {
    const { open, opened } = opening({ repositories: ['acme/api'] });

    await expect(open(task(), requested('web'))).rejects.toThrow(
      /no repository named web/,
    );
    expect(opened).toEqual([]);
  });

  it('rejects where the line works no repository', async () => {
    const { open, opened } = opening({ repositories: [] });

    await expect(open(task())).rejects.toThrow(/no repository/);
    expect(opened).toEqual([]);
  });

  it('rejects where the workspace has no GitHub installation', async () => {
    const { open, opened } = opening({ connected: false });

    await expect(open(task())).rejects.toThrow(NoGitHubInstallationError);
    expect(opened).toEqual([]);
  });

  it('remembers where it landed, so nothing has to read the note for it', async () => {
    const { open, saved } = opening();

    await open(task());

    expect(saved[0]?.pullRequests[0]?.value).toBe(
      'https://github.com/acme/widgets/pull/7',
    );
  });

  it('records that it opened the pull request', async () => {
    const { open, saved } = opening();

    await open(task());

    expect(saved[0]?.pullEvents().map((each) => each.kind)).toContain(
      'task.pull-request-opened',
    );
  });

  it('marks the task with its pull request and leaves an older holder to the release reaction', async () => {
    const { open, saved } = opening();

    await open(task());

    expect(saved.map((each) => each.id.value)).toEqual(['task_1']);
    expect(saved[0]?.pullEvents().map((each) => each.kind)).toContain(
      'task.marked',
    );
  });

  it('edits the one already open rather than opening another', async () => {
    const already = task().recordPullRequest(
      RUN,
      PullRequestUrl.of('https://github.com/acme/widgets/pull/1'),
      NOW,
      delivery(),
    );
    const { open, opened, edited, saved } = opening();

    const answered = await open(already, requested(null, 'what changed'));

    expect(answered.url).toBe('https://github.com/acme/widgets/pull/1');
    expect(edited).toEqual([
      {
        workspaceId: WorkspaceId.of('ws_1'),
        pullRequest: PullRequestUrl.of(
          'https://github.com/acme/widgets/pull/1',
        ),
        title: 'Fix the queue',
        body: 'what changed',
      },
    ]);
    expect(opened).toEqual([]);
    expect(saved).toEqual([]);
  });

  const closedOne = (merged: boolean) =>
    task()
      .recordPullRequest(
        RUN,
        PullRequestUrl.of('https://github.com/acme/widgets/pull/1'),
        NOW,
        delivery(),
      )
      .pullRequestClosed(
        PullRequestUrl.of('https://github.com/acme/widgets/pull/1'),
        NOW,
        { line: null, ranksAtHeldMove: [] },
        merged,
      );

  it('opens a new one where the one it opened was closed without merging, and records it beside the old one', async () => {
    const { open, opened, edited, saved } = opening();

    const answered = await open(closedOne(false), requested(null, 'again'));

    expect(answered.url).toBe('https://github.com/acme/widgets/pull/7');
    expect(edited).toEqual([]);
    expect(opened.map((each) => each.branch)).toEqual([
      'fix/fix-the-queue-task_1',
    ]);
    expect(saved[0]?.pullRequests.map((each) => each.value)).toEqual([
      'https://github.com/acme/widgets/pull/1',
      'https://github.com/acme/widgets/pull/7',
    ]);
    expect(saved[0]?.openPullRequests.map((each) => each.value)).toEqual([
      'https://github.com/acme/widgets/pull/7',
    ]);
  });

  it('edits a merged one rather than opening another', async () => {
    const { open, opened, edited, saved } = opening();

    const answered = await open(closedOne(true), requested(null, 'after'));

    expect(answered.url).toBe('https://github.com/acme/widgets/pull/1');
    expect(edited.map((each) => each.pullRequest.value)).toEqual([
      'https://github.com/acme/widgets/pull/1',
    ]);
    expect(opened).toEqual([]);
    expect(saved).toEqual([]);
  });

  it('opens one in another repository the line works, beside the one already open', async () => {
    const already = task().recordPullRequest(
      RUN,
      PullRequestUrl.of('https://github.com/acme/api/pull/1'),
      NOW,
      delivery(),
    );
    const { open, opened, edited, saved } = opening({
      repositories: ['acme/api', 'acme/widgets'],
    });

    const answered = await open(already, requested('widgets'));

    expect(answered.url).toBe('https://github.com/acme/widgets/pull/7');
    expect(edited).toEqual([]);
    expect(opened[0]?.repository).toEqual(Repository.of('acme/widgets'));
    expect(saved[0]?.pullRequests.map((each) => each.value)).toEqual([
      'https://github.com/acme/api/pull/1',
      'https://github.com/acme/widgets/pull/7',
    ]);
  });

  it('edits the one in the repository the agent names', async () => {
    const both = task()
      .recordPullRequest(
        RUN,
        PullRequestUrl.of('https://github.com/acme/api/pull/1'),
        NOW,
        delivery(),
      )
      .recordPullRequest(
        RUN,
        PullRequestUrl.of('https://github.com/acme/web/pull/2'),
        NOW,
        delivery(),
      );
    const { open, opened, edited } = opening({
      repositories: ['acme/api', 'acme/web'],
    });

    const answered = await open(both, requested('web', 'what changed'));

    expect(answered.url).toBe('https://github.com/acme/web/pull/2');
    expect(edited.map((each) => each.pullRequest.value)).toEqual([
      'https://github.com/acme/web/pull/2',
    ]);
    expect(opened).toEqual([]);
  });

  it('asks the agent to name a repository where several are worked, and edits none', async () => {
    const already = task().recordPullRequest(
      RUN,
      PullRequestUrl.of('https://github.com/acme/api/pull/1'),
      NOW,
      delivery(),
    );
    const { open, opened, edited } = opening({
      repositories: ['acme/api', 'acme/web'],
    });

    await expect(open(already)).rejects.toThrow(NoRepositoryError);
    expect(edited).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('keeps the body of the one already open where the agent hands over none', async () => {
    const already = task().recordPullRequest(
      RUN,
      PullRequestUrl.of('https://github.com/acme/widgets/pull/1'),
      NOW,
      delivery(),
    );
    const { open, edited } = opening();

    await open(already, requested(null, null));

    expect(edited[0]?.body).toBeNull();
  });

  it('opens one with an empty body where the agent hands over none', async () => {
    const { open, opened } = opening();

    await open(task(), requested(null, null));

    expect(opened[0]?.body).toBe('');
  });

  it('records it on the task as it is when GitHub answers, not as it was read before', async () => {
    const { open, saved } = opening({
      meanwhile: (task) =>
        task.reactTo(
          {
            kind: 'stays',
            closed: null,
            line: delivery(),
            body: TaskNoteBody.of('One more thing.'),
            anchor: null,
          },
          {
            at: NOW,
            voice: Voice.world(),
            fromOutside: false,
            attachments: [],
            ranksAtDestination: [],
            members: TeamMembers.of([]),
          },
        ) ?? task,
    });

    await open(task());

    expect(saved[0]?.notes).toHaveLength(1);
    expect(saved[0]?.pullRequests[0]?.value).toBe(
      'https://github.com/acme/widgets/pull/7',
    );
  });

  it('answers with the pull request recorded while GitHub was being called', async () => {
    const { open, saved } = opening({
      meanwhile: (task) =>
        task.recordPullRequest(
          RUN,
          PullRequestUrl.of('https://github.com/acme/widgets/pull/5'),
          NOW,
          delivery(),
        ),
    });

    const answered = await open(task());

    expect(answered.url).toBe('https://github.com/acme/widgets/pull/5');
    expect(saved).toEqual([]);
  });

  it('records nothing for a run the task detached', async () => {
    const { open, saved } = opening();

    await expect(open(task(), requested(), RunId.of('run_2'))).rejects.toThrow(
      InvalidTaskTransitionError,
    );
    expect(saved).toEqual([]);
  });

  describe('hooks', () => {
    it('calls the hooks before it opens one, with what the branch changes', async () => {
      const { open, hookCalls, compared } = opening();

      await open(task());

      expect(compared).toEqual([
        [
          WorkspaceId.of('ws_1'),
          Repository.of('acme/widgets'),
          'fix/fix-the-queue-task_1',
          null,
        ],
      ]);
      expect(hookCalls).toEqual([
        {
          on: 'pull-request.opening',
          pullRequest: null,
          repository: 'acme/widgets',
          branch: 'fix/fix-the-queue-task_1',
          title: 'Fix the queue',
          changed: ['db/migrations/0042_add_index.sql', 'src/queue.ts'],
          changedComplete: true,
        },
      ]);
    });

    it('holds pushes to the branch from before it reads what changed until the pull request is open', async () => {
      const { open, openings, held } = opening();

      await open(task());

      expect(held).toEqual([['ws_1 acme/widgets fix/fix-the-queue-task_1']]);
      expect(openings.marks.size).toBe(0);
    });

    it('lets pushes go on again when a hook denies the pull request', async () => {
      const { open, openings } = opening({
        decision: { kind: 'denied', reason: 'No.' },
      });

      await expect(open(task())).rejects.toThrow(PullRequestHookDeniedError);

      expect(openings.marks.size).toBe(0);
    });

    it('holds no push where no hook listens', async () => {
      const { open, held } = opening({ listening: false });

      await open(task());

      expect(held).toEqual([]);
    });

    it('tells the hooks when GitHub may have left changed files out', async () => {
      const { open, hookCalls } = opening({ comparedInFull: false });

      await open(task());

      expect(hookCalls).toMatchObject([{ changedComplete: false }]);
    });

    it('opens nothing and tells the agent why when a hook denies it', async () => {
      const { open, opened, saved } = opening({
        decision: {
          kind: 'denied',
          reason:
            'The hook core/dba-review denied the pull request: migrations need a DBA.',
        },
      });

      await expect(open(task())).rejects.toThrow(
        'A hook blocked the pull request. No pull request was opened. The hook core/dba-review denied the pull request: migrations need a DBA.',
      );
      expect(opened).toEqual([]);
      expect(saved).toEqual([]);
    });

    it('calls no hooks for a task that already has one', async () => {
      const { open, hookCalls } = opening();

      await open(
        task().recordPullRequest(
          RUN,
          PullRequestUrl.of('https://github.com/acme/widgets/pull/3'),
          NOW,
          delivery(),
        ),
      );

      expect(hookCalls).toEqual([]);
    });

    it('compares nothing where no hook can learn of the task', async () => {
      const { open, compared, opened } = opening({ viewed: false });

      await open(task());

      expect(compared).toEqual([]);
      expect(opened).toHaveLength(1);
    });

    it('calls neither GitHub nor a hook when none listens for a pull request opening', async () => {
      const { open, compared, hookCalls, listened, opened } = opening({
        listening: false,
      });

      await open(task());

      expect(listened).toEqual([['team_1', 'pull-request.opening']]);
      expect(compared).toEqual([]);
      expect(hookCalls).toEqual([]);
      expect(opened).toHaveLength(1);
    });
  });
});

describe('a pull request GitHub’s API limit kept from opening', () => {
  const RESET = new Date('2026-08-31T09:40:00.000Z');
  const WIDGETS = Repository.of('acme/widgets');
  const heldFor = (runId = RUN, resetsAt = NOW, station = 'station_1') =>
    PullRequestOpeningHold.placed({
      taskId: task().id,
      repository: WIDGETS,
      runId,
      stationId: StationId.of(station),
      title: PullRequestTitle.of('Fix the queue'),
      body: 'why',
      resetsAt,
      now: new Date(NOW.getTime() - 60 * 60_000),
    });

  it('is held until the limit resets, for Spotlight to open then, rather than failing the run', async () => {
    const { attempt, holds, opened, saved } = opening({ limitedUntil: RESET });

    expect(await attempt(task())).toEqual({ heldUntil: RESET });
    expect([...holds.values()].map((each) => each.until)).toEqual([RESET]);
    expect(opened).toEqual([]);
    expect(saved).toEqual([]);
  });

  it('opens once due and lands on the task, though the run that asked for it has ended', async () => {
    const { openHeld, holds, opened, saved, stations } = opening();
    // The task has moved on from the station its run asked at.
    const hold = heldFor(RunId.of('run_ended'), NOW, 'station_asked');
    holds.set('task_1:acme/widgets', hold);

    await openHeld(task(), hold);

    expect(stations).toEqual(['station_asked']);

    expect(opened.map((each) => each.body)).toEqual(['why']);
    expect(saved[0]?.pullRequests[0]?.value).toBe(
      'https://github.com/acme/widgets/pull/7',
    );
    expect(holds.size).toBe(0);
  });

  it('is let go when the task has one there by then, or is gone', async () => {
    const already = task().recordPullRequest(
      RUN,
      PullRequestUrl.of('https://github.com/acme/widgets/pull/1'),
      NOW,
      delivery(),
    );
    const { openHeld, holds, opened } = opening();

    holds.set('task_1:acme/widgets', heldFor());
    await openHeld(already, heldFor());
    holds.set('task_1:acme/widgets', heldFor());
    await openHeld(null, heldFor());

    expect(opened).toEqual([]);
    expect(holds.size).toBe(0);
  });

  it('is held to the next reset when GitHub refuses it again', async () => {
    const { openHeld, holds, saved } = opening({ limitedUntil: RESET });

    await openHeld(task(), heldFor());

    expect([...holds.values()]).toMatchObject([{ until: RESET, tries: 1 }]);
    expect(saved).toEqual([]);
  });

  it('is let go, and said on the task, when GitHub refuses it for another reason', async () => {
    const { openHeld, holds, warned, saved } = opening({ connected: false });
    holds.set('task_1:acme/widgets', heldFor());

    await openHeld(task(), heldFor());

    expect(holds.size).toBe(0);
    expect(warned).toHaveLength(1);
    expect(saved[saved.length - 1]?.notes.slice(-1)[0]?.body.value).toMatch(
      /^Spotlight did not open the held pull request in acme\/widgets: .+\.$/,
    );
  });

  it('is let go, and said on the task, once GitHub refused it six times', async () => {
    const { openHeld, holds, saved } = opening({ limitedUntil: RESET });
    let hold = heldFor();

    for (let tries = 0; tries < 6; tries += 1) {
      holds.set('task_1:acme/widgets', hold);
      await openHeld(task(), hold);
      hold = holds.get('task_1:acme/widgets') ?? hold;
    }

    expect(holds.size).toBe(0);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.notes.slice(-1)[0]?.body.value).toBe(
      'Spotlight did not open the held pull request in acme/widgets: GitHub would not open the pull request: the API limit resets at 09:40 UTC.',
    );
  });

  it('ends the hold once the run opens the pull request itself', async () => {
    const { open, holds } = opening();
    holds.set('task_1:acme/widgets', heldFor());

    await open(task());

    expect(holds.size).toBe(0);
  });
});

describe('OpenPullRequest, an opening whose outcome Spotlight did not learn (R11-P2-96)', () => {
  const URL_7 = 'https://github.com/acme/widgets/pull/7';
  const snapshot = (over: Partial<NewestPullRequest> = {}) =>
    partial<NewestPullRequest>({
      url: PullRequestUrl.of(URL_7),
      repository: Repository.of('acme/widgets'),
      number: 7,
      state: 'open',
      openedAt: new Date(NOW.getTime() + 60_000),
      base: 'main',
      title: 'Fix the queue',
      authorIsBot: true,
      ...over,
    });

  it('takes the one a bot opened from the branch as asked, and records it on the task', async () => {
    const { reconcile, saved, opened } = opening({ newest: snapshot() });

    await expect(reconcile(task())).resolves.toEqual({
      kind: 'opened',
      url: URL_7,
    });
    expect(saved.map((each) => each.pullRequests)).toEqual([
      [PullRequestUrl.of(URL_7)],
    ]);
    expect(opened).toEqual([]);
  });

  it('finds none opened where GitHub has none, or only an older closed one, and records nothing', async () => {
    const none = opening({ newest: null });
    const older = opening({
      newest: snapshot({
        openedAt: new Date(NOW.getTime() - 3_600_000),
        state: 'closed',
      }),
    });

    await expect(none.reconcile(task())).resolves.toEqual({
      kind: 'not-opened',
    });
    await expect(older.reconcile(task())).resolves.toEqual({
      kind: 'not-opened',
    });
    expect([...none.saved, ...older.saved]).toEqual([]);
  });

  it('stays unknown for a newer one that a person opened, or an older one still open', async () => {
    const byAPerson = opening({ newest: snapshot({ authorIsBot: false }) });
    const olderOpen = opening({
      newest: snapshot({ openedAt: new Date(NOW.getTime() - 3_600_000) }),
    });

    await expect(byAPerson.reconcile(task())).resolves.toEqual({
      kind: 'unknown',
    });
    await expect(olderOpen.reconcile(task())).resolves.toEqual({
      kind: 'unknown',
    });
    expect([...byAPerson.saved, ...olderOpen.saved]).toEqual([]);
  });

  it('has the edit sent again where the task has its pull request, without asking GitHub', async () => {
    const { reconcile, asked } = opening({ newest: 'unreachable' });
    const owning = task().recordPullRequest(
      RUN,
      PullRequestUrl.of(URL_7),
      NOW,
      delivery(),
    );

    await expect(reconcile(owning)).resolves.toEqual({ kind: 'not-opened' });
    expect(asked()).toBe(0);
  });

  it('throws while GitHub cannot be reached', async () => {
    const { reconcile } = opening({ newest: 'unreachable' });

    await expect(reconcile(task())).rejects.toBeInstanceOf(
      GitHubUnansweredError,
    );
  });
});
