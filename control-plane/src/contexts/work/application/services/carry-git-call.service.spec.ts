import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import type {
  GitAnswer,
  GitCall,
} from '@github/application/ports/repository-git.port';
import type { LeasedWork } from '@runners/application/ports/runners.port';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type {
  PushRead,
  ReceivePackPort,
} from '@work/application/ports/receive-pack.port';
import type { LeasedReviewWork } from '@work/application/ports/review-work-access.port';
import { runLeasesOver } from '@work/application/ports/runs.fake-spec';
import { CarryGitCall } from '@work/application/services/carry-git-call.service';
import type { LaterPushHook } from '@work/application/services/later-push-hook';
import {
  aChatDispatch,
  aTaskDispatch,
  dispatchesOf,
  leasedRunFor,
  type RunRequested,
  runWorksOver,
} from '@work/application/services/run-works.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import { trialOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { LineRepositories } from '@work/domain/value-objects/line-repositories.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-08-30T09:00:00.000Z');

const call: GitCall = {
  method: 'GET',
  path: '/info/refs',
  search: '?service=git-upload-pack',
  headers: {},
  body: null,
};

const FROM = 'a'.repeat(40);
const PUSHED = 'b'.repeat(40);
const UNREADABLE = 'unreadable';

const push: GitCall = {
  method: 'POST',
  path: '/git-receive-pack',
  search: '',
  headers: {},
  body: null,
};

const forwarded: GitCall = { ...push, path: '/forwarded' };

const REFUSED = { status: 200, headers: {}, body: null };

const heads: GitCall = {
  method: 'GET',
  path: '/info/refs',
  search: '?service=git-receive-pack',
  headers: {},
  body: null,
};

const reporting =
  (report: 'kept' | 'lost') =>
  (...refs: readonly string[]): ReceivePackPort => {
    const updates = refs.map((ref) =>
      RefUpdate.of({ ref, from: FROM, to: PUSHED, rewrites: false }),
    );

    return {
      read: vi.fn(async (): Promise<PushRead> => ({
        kind: 'read',
        push: {
          updates,
          call: forwarded,
          headsCall: heads,
          reported: (answer, outcome) => ({
            ...answer,
            body: {
              async *[Symbol.asyncIterator]() {
                yield new Uint8Array();
                await (report === 'kept'
                  ? outcome.accepted(updates)
                  : outcome.unknown());
              },
            },
          }),
          // The fake GitHub answers a heads read with each ref's head as a header.
          heads: async (answer) =>
            new Map(
              Object.entries(answer.headers).map(
                ([ref, sha]) => [ref, CommitSha.of(sha)] as const,
              ),
            ),
          refused: vi.fn(async (reason: string) => ({
            ...REFUSED,
            headers: { reason },
          })),
        },
      })),
    };
  };

const pushing = reporting('kept');

const delivery = (workspaceId = 'ws_1', backlogId = 'station_1') =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of(workspaceId),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of(backlogId),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of('station_completed'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 1,
        color: '#a3a8b0',
        kind: 'completed',
      }),
    ],
  });

const added = () =>
  Task.add({
    line: delivery(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.between(null, null),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  });

const task = () =>
  Task.rehydrate({ ...added(), currentRunId: RunId.of('run_1') });

const chat = () =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    harness: HarnessId.of('dev'),
    repositories: [Repository.of('acme/planning')],
    body: ChatMessageBody.of('Plan the queue.'),
    now: NOW,
    newId: () => 'chat_1',
  });

const lineWorking = (repositories: readonly string[]): LineMap => {
  const repos = repositories.map((each) => Repository.of(each));

  return partial<LineMap>({
    repositories: partial<LineRepositories>({ all: repos }),
  });
};

interface Claimed {
  readonly run: LeasedRunFacts;
  readonly requested: RunRequested;
}

const RUN = RunId.of('run_1');

const enqueued = (requested: RunRequested = 'task'): Claimed => ({
  run: leasedRunFor(RUN, 'dev', requested, { state: 'queued' }),
  requested,
});

const claimedBy = (
  runner: string,
  requested: RunRequested = 'task',
): Claimed => ({
  run: leasedRunFor(RUN, 'dev', requested, {
    claimedBy: RunnerId.of(runner),
  }),
  requested,
});

const TRIAL = Dispatch.trialOrdered({
  order: trialOrderOf(RUN),
  id: RUN,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: null,
  subject: {
    kind: 'trial',
    basedOn: RunId.of('run_0'),
    taskId: TaskId.of('task_1'),
    stationId: StationId.of('station_1'),
    asOf: NOW,
    repositories: [
      { path: 'widgets', repository: Repository.of('acme/widgets') },
    ],
    followUp: null,
  },
  configuredAs: StationConfig.rehydrate(
    {
      prompt: null,
      harness: 'dev',
      model: null,
      effort: null,
      profile: null,
      image: null,
      repositories: [],
      skills: [],
      tools: [],
      decisions: false,
      memories: false,
      memoryFiles: [],
    },
    'f'.repeat(64),
  ),
  now: NOW,
});

const CHECK_OF_RUN: LeasedReviewWork = {
  runId: RUN,
  taskId: null,
  repository: null,
};

const DIFF_OF_TASK: LeasedReviewWork = {
  runId: null,
  taskId: TaskId.of('task_1'),
  repository: 'Widgets',
};

const dispatchOf = (requested: RunRequested) => {
  switch (requested) {
    case 'task':
      return aTaskDispatch(RUN, TaskId.of('task_1'), StationId.of('station_1'));
    case 'chat':
      return aChatDispatch(RUN, ChatId.of('chat_1'));
    case 'trial':
      return TRIAL;
    case 'search':
    case 'spec':
      return null;
  }
};

const carrying = (
  claimed: Claimed | null,
  existing: Task | null,
  repositories: readonly string[] = ['acme/widgets'],
  checking: LeasedReviewWork | null = null,
  held: LeasedWork | null = checking &&
    (checking.runId
      ? { kind: 'check', id: 'stack_1' }
      : { kind: 'diff', id: 'diff_1' }),
  receivePack: ReceivePackPort = pushing('refs/heads/fix/icons'),
  laterPushes: LaterPushHook = partial<LaterPushHook>({
    refusal: async () => null,
  }),
  effects = new InMemoryEffects(),
) => {
  const git = {
    call: vi.fn(
      async (
        _workspaceId: WorkspaceId,
        _repository: Repository,
        _call: GitCall,
      ): Promise<GitAnswer> => ({ status: 200, headers: {}, body: null }),
    ),
  };
  const checks = { leasedWork: vi.fn(async () => checking) };
  const leases = { leaseOf: vi.fn(async () => held) };
  const clock = {
    now: () => NOW,
    sleep: vi.fn(async (_ms: number, _cancelled?: AbortSignal) => {}),
  };
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  const tasks = {
    find: vi.fn(async () => existing),
    startingFrom: vi.fn(async () => []),
    linkedTo: vi.fn(async () => []),
    blockersAmong: vi.fn(async () => []),
    onBranch: vi.fn(async () => null),
    save: vi.fn(async (_task: Task) => {}),
  };

  const service = new CarryGitCall(
    runWorksOver(
      runLeasesOver(() => claimed?.run ?? null),
      partial<TaskRepository>(tasks),
      partial<ChatRepository>({
        find: vi.fn(async () => chat()),
      }),
      partial<LineMapsPort>({
        findByStation: vi.fn(async () => lineWorking(repositories)),
      }),
      dispatchesOf(
        ...[claimed && dispatchOf(claimed.requested)].filter(
          (each): each is Dispatch => Boolean(each),
        ),
      ),
      { now: () => new Date(), sleep: async () => {} },
      undefined,
      undefined,
      effects,
    ),
    {
      isConnected: vi.fn(async () => true),
    },
    git,
    checks,
    leases,
    receivePack,
    laterPushes,
    clock,
    logger,
  );

  return { service, git, checks, leases, tasks, logger, clock, effects };
};

const textOf = async (
  body: AsyncIterable<Uint8Array> | null,
): Promise<string> => {
  let text = '';
  for await (const chunk of body ?? []) {
    text += new TextDecoder().decode(chunk);
  }
  return text;
};

describe('CarryGitCall', () => {
  it('carries the call to the line’s repository named at the door', async () => {
    const { service, git } = carrying(claimedBy('runner_1'), task());

    await service.carry(
      'run_1',
      'runner_1',
      'widgets',
      'git-upload-pack',
      call,
    );

    expect(git.call).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      Repository.of('acme/widgets'),
      call,
    );
  });

  describe('a push that adds files to an open pull request', () => {
    const TASK = 'refs/heads/fix/fix-the-queue-task_1';

    const pushingWith = async (headers: GitCall['headers']) => {
      const refusal = vi.fn(async () => 'A hook blocked this push.');
      const { service, git } = carrying(
        claimedBy('runner_1'),
        task(),
        undefined,
        undefined,
        undefined,
        pushing(TASK),
        partial<LaterPushHook>({ refusal }),
      );
      const answer = await service.carry(
        'run_1',
        'runner_1',
        'widgets',
        'git-receive-pack',
        { ...push, headers },
      );

      return { answer, git, refusal };
    };

    it('reaches nothing on GitHub when a hook blocks it', async () => {
      const { answer, git, refusal } = await pushingWith({
        'spotlight-lists-push-files': '1',
      });

      expect(answer?.headers).toEqual({ reason: 'A hook blocked this push.' });
      expect(git.call).not.toHaveBeenCalled();
      expect(refusal).toHaveBeenCalledWith({
        runId: RunId.of('run_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        repository: Repository.of('acme/widgets'),
        updates: [expect.objectContaining({ ref: TASK })],
      });
    });

    it('goes on as before from an older runner, which does not say that it lists files', async () => {
      const { git, refusal } = await pushingWith({});

      expect(git.call).toHaveBeenCalled();
      expect(refusal).not.toHaveBeenCalled();
    });
  });

  it('tells git in plain text that Spotlight could not reach GitHub when GitHub sent no answer', async () => {
    const { service, git } = carrying(claimedBy('runner_1'), task());
    git.call.mockRejectedValue(
      new GitHubUnansweredError(
        'GET /info/refs',
        new Error('getaddrinfo EAI_AGAIN github.com'),
      ),
    );

    const answer = await service.carry(
      'run_1',
      'runner_1',
      'widgets',
      'git-upload-pack',
      call,
    );

    expect(answer).toMatchObject({
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
    expect(await textOf(answer?.body ?? null)).toBe(
      'Spotlight could not reach GitHub.\n',
    );
  });

  it('passes on an error that is not GitHub going unanswered', async () => {
    const { service, git } = carrying(claimedBy('runner_1'), task());
    git.call.mockRejectedValue(new Error('disk full'));

    await expect(
      service.carry('run_1', 'runner_1', 'widgets', 'git-upload-pack', call),
    ).rejects.toThrow('disk full');
  });

  it('carries a chat’s call to a repository of the chat', async () => {
    const { service, git } = carrying(claimedBy('runner_1', 'chat'), null);

    await service.carry(
      'run_1',
      'runner_1',
      'planning',
      'git-upload-pack',
      call,
    );

    expect(git.call).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      Repository.of('acme/planning'),
      call,
    );
  });

  it('carries a push from a chat to a repository of the chat', async () => {
    const { service, git } = carrying(claimedBy('runner_1', 'chat'), null);

    await service.carry(
      'run_1',
      'runner_1',
      'planning',
      'git-receive-pack',
      call,
    );

    expect(git.call).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      Repository.of('acme/planning'),
      call,
    );
  });

  it('carries a chat’s push of its own branch as the commands were read', async () => {
    const { service, git } = carrying(claimedBy('runner_1', 'chat'), null);

    await service.carry(
      'run_1',
      'runner_1',
      'planning',
      'git-receive-pack',
      push,
    );

    expect(git.call).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      Repository.of('acme/planning'),
      forwarded,
    );
  });

  it('marks a chat’s push before it carries it', async () => {
    const { service, git, effects } = carrying(
      claimedBy('runner_1', 'chat'),
      null,
    );
    const marked: (readonly string[])[] = [];

    git.call.mockImplementation(async () => {
      marked.push(await effects.scopesUnder('run:run_1:'));

      return { status: 200, headers: {}, body: null };
    });

    await service.carry(
      'run_1',
      'runner_1',
      'planning',
      'git-receive-pack',
      push,
    );

    expect(marked[0]).toEqual(['run:run_1:push']);
  });

  it('carries no push of a chat that it could not mark', async () => {
    const effects = new InMemoryEffects();
    const { service, git } = carrying(
      claimedBy('runner_1', 'chat'),
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      effects,
    );

    vi.spyOn(effects, 'claim').mockRejectedValue(new Error('disk full'));

    await expect(
      service.carry('run_1', 'runner_1', 'planning', 'git-receive-pack', push),
    ).rejects.toThrow('disk full');
    expect(git.call).not.toHaveBeenCalled();
  });

  it('marks nothing for the probe before a large push, or for a push it refuses', async () => {
    for (const refs of [[], ['refs/heads/main']]) {
      const { service, effects } = carrying(
        claimedBy('runner_1', 'chat'),
        null,
        undefined,
        undefined,
        undefined,
        pushing(...refs),
      );

      await service.carry(
        'run_1',
        'runner_1',
        'planning',
        'git-receive-pack',
        push,
      );

      expect(await effects.scopesUnder('run:run_1:')).toEqual([]);
    }
  });

  it('answers a chat’s push to the default branch with the refusal, and carries nothing', async () => {
    const { service, git } = carrying(
      claimedBy('runner_1', 'chat'),
      null,
      undefined,
      null,
      null,
      pushing('refs/heads/fix/icons', 'refs/heads/main'),
    );

    await expect(
      service.carry('run_1', 'runner_1', 'planning', 'git-receive-pack', push),
    ).resolves.toEqual({
      ...REFUSED,
      headers: {
        reason:
          'main is the default branch. Push the change to a new branch and open a pull request.',
      },
    });
    expect(git.call).not.toHaveBeenCalled();
  });

  it('answers a push it cannot read, and carries nothing', async () => {
    const unreadable = { status: 400, headers: {}, body: null };
    const { service, git } = carrying(
      claimedBy('runner_1', 'chat'),
      null,
      undefined,
      null,
      null,
      {
        read: async () => ({ kind: 'unreadable', answer: unreadable }),
      },
    );

    await expect(
      service.carry('run_1', 'runner_1', 'planning', 'git-receive-pack', push),
    ).resolves.toBe(unreadable);
    expect(git.call).not.toHaveBeenCalled();
  });

  it('refuses a task run’s push to the default branch without asking GitHub, and carries nothing', async () => {
    const { service, git, tasks } = carrying(
      claimedBy('runner_1'),
      task(),
      undefined,
      null,
      null,
      pushing('refs/heads/main'),
    );

    await expect(
      service.carry('run_1', 'runner_1', 'widgets', 'git-receive-pack', push),
    ).resolves.toEqual({
      ...REFUSED,
      headers: {
        reason: `This task pushes only its own branch, ${task().branch.value}, not main. Push the change to ${task().branch.value}.`,
      },
    });
    expect(git.call).not.toHaveBeenCalled();
    expect(tasks.save).not.toHaveBeenCalled();
  });

  it('carries a task run’s push to its own branch, and keeps the commit it pushed once GitHub reports it', async () => {
    const { service, git, tasks } = carrying(
      claimedBy('runner_1'),
      task(),
      undefined,
      null,
      null,
      pushing(`refs/heads/${task().branch.value}`),
    );

    const answer = await service.carry(
      'run_1',
      'runner_1',
      'widgets',
      'git-receive-pack',
      push,
    );

    expect(git.call).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      Repository.of('acme/widgets'),
      forwarded,
    );
    expect(tasks.save).not.toHaveBeenCalled();
    for await (const _ of answer?.body ?? []) {
      continue;
    }
    const saved = firstOf(tasks.save.mock.calls)?.[0];

    if (!saved) {
      throw new Error('expected a saved task');
    }

    expect(
      saved.pushedHeads.map((each) => [
        each.repository.value,
        each.commit.value,
      ]),
    ).toEqual([['acme/widgets', PUSHED]]);
  });

  describe('a task run’s push whose report is lost', () => {
    const own = () => `refs/heads/${task().branch.value}`;

    const savedHeads = (tasks: { save: { mock: { calls: Task[][] } } }) =>
      firstOf(tasks.save.mock.calls)?.[0]?.pushedHeads.map((each) => [
        each.repository.value,
        each.commit.value,
      ]) ?? [];

    const drained = async (
      body: AsyncIterable<Uint8Array> | null | undefined,
    ) => {
      for await (const _ of body ?? []) {
        continue;
      }
    };

    // Each read of the heads takes the next head of the branch; the last one stays.
    const lost = (
      branchAt: readonly string[],
      carry: 'cut' | 'unreported' | 'reported' = 'unreported',
      existing: Task = task(),
    ) => {
      const carried = carrying(
        claimedBy('runner_1'),
        existing,
        undefined,
        null,
        null,
        reporting(carry === 'reported' ? 'kept' : 'lost')(own()),
      );
      let reads = 0;
      carried.git.call.mockImplementation(async (_ws, _repo, carriedCall) => {
        if (carriedCall === heads) {
          const head =
            itemAt(branchAt, Math.min(reads, branchAt.length - 1)) ?? '';
          reads += 1;

          if (head === UNREADABLE) {
            throw new Error('other side closed');
          }

          return { status: 200, headers: { [own()]: head }, body: null };
        }
        if (carry === 'cut') {
          throw new GitHubUnansweredError(
            'POST /git-receive-pack',
            new Error('other side closed'),
          );
        }
        return { status: 200, headers: {}, body: null };
      });

      return carried;
    };

    const carried = async (service: CarryGitCall) => {
      const answer = await service.carry(
        'run_1',
        'runner_1',
        'widgets',
        'git-receive-pack',
        push,
      );
      await drained(answer?.body);
    };

    it('keeps the pushed commit when GitHub sent no answer but the branch moved from `from` to it', async () => {
      const { service, git, tasks } = lost([FROM, PUSHED], 'cut');

      await expect(
        service.carry('run_1', 'runner_1', 'widgets', 'git-receive-pack', push),
      ).resolves.toMatchObject({ status: 502 });

      await vi.waitFor(() =>
        expect(savedHeads(tasks)).toEqual([['acme/widgets', PUSHED]]),
      );
      expect(git.call).toHaveBeenLastCalledWith(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/widgets'),
        heads,
      );
    });

    it('keeps the pushed commit when the report never arrives but the branch moved from `from` to it', async () => {
      const { service, tasks } = lost([FROM, PUSHED]);

      await carried(service);

      await vi.waitFor(() =>
        expect(savedHeads(tasks)).toEqual([['acme/widgets', PUSHED]]),
      );
    });

    it('keeps nothing when a person had already pushed the commit onto the one Spotlight pushed, so GitHub refused this push', async () => {
      // Spotlight pushed FROM; a person pushed PUSHED on top; the run pushes FROM→PUSHED, which the guard allows.
      const pushedFrom = task().pushedTo(
        Repository.of('acme/widgets'),
        [RefUpdate.of({ ref: own(), from: '0'.repeat(40), to: FROM })],
        NOW,
      );
      const { service, git, tasks } = lost([PUSHED], 'unreported', pushedFrom);

      await carried(service);

      await vi.waitFor(() => expect(git.call).toHaveBeenCalledTimes(5));
      expect(tasks.save).not.toHaveBeenCalled();
    });

    it('keeps the commit when someone else pushed the same commit between the first read and the push, as if this push had won', async () => {
      const { service, tasks } = lost([FROM, PUSHED]);

      await carried(service);

      await vi.waitFor(() =>
        expect(savedHeads(tasks)).toEqual([['acme/widgets', PUSHED]]),
      );
    });

    it('reads the heads again while GitHub may still be applying the push', async () => {
      const { service, tasks, clock } = lost([FROM, FROM, PUSHED]);

      await carried(service);

      await vi.waitFor(() =>
        expect(savedHeads(tasks)).toEqual([['acme/widgets', PUSHED]]),
      );
      expect(clock.sleep).toHaveBeenCalledTimes(1);
    });

    it('keeps nothing when the branch never moves to the pushed commit', async () => {
      const { service, git, tasks, logger, clock } = lost([FROM]);

      await carried(service);

      await vi.waitFor(() => expect(git.call).toHaveBeenCalledTimes(5));
      expect(clock.sleep).toHaveBeenCalledTimes(2);
      expect(tasks.save).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('keeps nothing, and says so, when it cannot read the heads before the push', async () => {
      const { service, git, tasks, logger } = lost([UNREADABLE, PUSHED]);

      await carried(service);

      await vi.waitFor(() =>
        expect(logger.warn).toHaveBeenCalledWith(
          expect.anything(),
          'Could not read whether a push with no report landed',
        ),
      );
      expect(git.call).toHaveBeenCalledTimes(2);
      expect(tasks.save).not.toHaveBeenCalled();
    });

    it('keeps nothing, and says so, when it cannot read the heads after the push', async () => {
      const { service, git, tasks, logger } = lost([FROM, UNREADABLE]);

      await carried(service);

      await vi.waitFor(() =>
        expect(logger.warn).toHaveBeenCalledWith(
          expect.anything(),
          'Could not read whether a push with no report landed',
        ),
      );
      expect(git.call).toHaveBeenCalledTimes(5);
      expect(tasks.save).not.toHaveBeenCalled();
    });

    it('stops reading at shutdown, and shuts down once the reads it began settle', async () => {
      const { service, git, tasks, clock } = lost([FROM]);
      clock.sleep.mockImplementation(
        async (_ms: number, cancelled?: AbortSignal) =>
          new Promise<void>((resolve) => {
            cancelled?.addEventListener('abort', () => resolve());
          }),
      );

      await carried(service);
      await vi.waitFor(() => expect(clock.sleep).toHaveBeenCalledTimes(1));
      await service.onModuleDestroy();

      expect(git.call).toHaveBeenCalledTimes(3);
      expect(tasks.save).not.toHaveBeenCalled();
    });

    it('reads the heads once beside a push GitHub reported, and keeps what the report says', async () => {
      const { service, git, tasks } = lost([PUSHED], 'reported');

      await carried(service);

      expect(git.call).toHaveBeenCalledTimes(2);
      expect(savedHeads(tasks)).toEqual([['acme/widgets', PUSHED]]);
    });
  });

  it('carries no push from a chat to a repository it did not check out', async () => {
    const { service, git } = carrying(claimedBy('runner_1', 'chat'), null);

    await expect(
      service.carry('run_1', 'runner_1', 'billing', 'git-receive-pack', call),
    ).resolves.toBeNull();
    expect(git.call).not.toHaveBeenCalled();
  });

  it('carries nothing for a run its task detached', async () => {
    const { service, git } = carrying(claimedBy('runner_1'), added());

    await expect(
      service.carry('run_1', 'runner_1', 'widgets', 'git-upload-pack', call),
    ).resolves.toBeNull();
    expect(git.call).not.toHaveBeenCalled();
  });

  it('rejects a runner that does not lease the run', async () => {
    const { service, git } = carrying(claimedBy('runner_1'), task());

    await expect(
      service.carry('run_1', 'runner_2', 'widgets', 'git-upload-pack', call),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(git.call).not.toHaveBeenCalled();
  });

  it('rejects a run nobody leases', async () => {
    const { service, git } = carrying(enqueued(), task());

    await expect(
      service.carry('run_1', 'runner_1', 'widgets', 'git-upload-pack', call),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(git.call).not.toHaveBeenCalled();
  });

  it('says nothing to carry where the line does not work that repository', async () => {
    const { service, git } = carrying(claimedBy('runner_1'), task());

    await expect(
      service.carry('run_1', 'runner_1', 'other', 'git-upload-pack', call),
    ).resolves.toBeNull();
    expect(git.call).not.toHaveBeenCalled();
  });

  it('rejects a run that does not exist', async () => {
    const { service } = carrying(null, null);

    await expect(
      service.carry('run_1', 'runner_1', 'widgets', 'git-upload-pack', call),
    ).rejects.toMatchObject({ kind: 'not-found' });
  });

  describe('a replay', () => {
    it('fetches the repositories it checks out', async () => {
      const { service, git } = carrying(claimedBy('runner_1', 'trial'), null);

      await service.carry(
        'run_1',
        'runner_1',
        'widgets',
        'git-upload-pack',
        call,
      );

      expect(git.call).toHaveBeenCalledWith(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/widgets'),
        call,
      );
    });

    it('is never let near a push', async () => {
      const { service, git } = carrying(claimedBy('runner_1', 'trial'), null);

      await expect(
        service.carry('run_1', 'runner_1', 'widgets', 'git-receive-pack', call),
      ).rejects.toMatchObject({ kind: 'conflict' });
      expect(git.call).not.toHaveBeenCalled();
    });

    it('allows no repository it does not check out', async () => {
      const { service, git } = carrying(claimedBy('runner_1', 'trial'), null, [
        'acme/widgets',
        'acme/gadgets',
      ]);

      await expect(
        service.carry('run_1', 'runner_1', 'gadgets', 'git-upload-pack', call),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });
  });

  describe('a runner that leases a check of the run', () => {
    it('reads the repository though it never leased the run', async () => {
      const { service, git, checks } = carrying(
        claimedBy('runner_1'),
        task(),
        undefined,
        CHECK_OF_RUN,
      );

      await service.carry(
        'stack_1',
        'runner_2',
        'widgets',
        'git-upload-pack',
        call,
      );

      expect(checks.leasedWork).toHaveBeenCalledWith(
        { kind: 'check', id: 'stack_1' },
        RunnerId.of('runner_2'),
        NOW,
      );
      expect(git.call).toHaveBeenCalledWith(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/widgets'),
        call,
      );
    });

    it('reads it even once the task has moved on', async () => {
      const { service, git } = carrying(
        claimedBy('runner_1'),
        added(),
        undefined,
        CHECK_OF_RUN,
      );

      await service.carry(
        'stack_1',
        'runner_2',
        'widgets',
        'git-upload-pack',
        call,
      );

      expect(git.call).toHaveBeenCalled();
    });

    it('is never let near a push', async () => {
      const { service, git } = carrying(
        claimedBy('runner_1'),
        task(),
        undefined,
        CHECK_OF_RUN,
      );

      await expect(
        service.carry('run_1', 'runner_2', 'widgets', 'git-receive-pack', call),
      ).rejects.toMatchObject({ kind: 'conflict' });
      expect(git.call).not.toHaveBeenCalled();
    });

    it('says nothing to carry where the line does not work that repository', async () => {
      const { service, git } = carrying(
        claimedBy('runner_1'),
        task(),
        undefined,
        CHECK_OF_RUN,
      );

      await expect(
        service.carry('stack_1', 'runner_2', 'other', 'git-upload-pack', call),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });
  });

  describe('a runner that leases a check of a replay', () => {
    it('reads the repository the replay checked out, though its line no longer works it', async () => {
      const { service, git } = carrying(
        claimedBy('runner_1', 'trial'),
        null,
        [],
        CHECK_OF_RUN,
      );

      await service.carry(
        'stack_1',
        'runner_2',
        'widgets',
        'git-upload-pack',
        call,
      );

      expect(git.call).toHaveBeenCalledWith(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/widgets'),
        call,
      );
    });

    it('is never let near a push', async () => {
      const { service, git } = carrying(
        claimedBy('runner_1', 'trial'),
        null,
        undefined,
        CHECK_OF_RUN,
      );

      await expect(
        service.carry('run_1', 'runner_2', 'widgets', 'git-receive-pack', call),
      ).rejects.toMatchObject({ kind: 'conflict' });
      expect(git.call).not.toHaveBeenCalled();
    });

    it('allows no repository the replay did not check out', async () => {
      const { service, git } = carrying(
        claimedBy('runner_1', 'trial'),
        null,
        ['acme/widgets', 'acme/gadgets'],
        CHECK_OF_RUN,
      );

      await expect(
        service.carry(
          'stack_1',
          'runner_2',
          'gadgets',
          'git-upload-pack',
          call,
        ),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });
  });

  describe('a runner that leases a push diff of a task', () => {
    it('reads the repository of the task’s line, with no run behind it', async () => {
      const { service, git, checks } = carrying(
        null,
        task(),
        undefined,
        DIFF_OF_TASK,
      );

      await service.carry(
        'diff_1',
        'runner_2',
        'widgets',
        'git-upload-pack',
        call,
      );

      expect(checks.leasedWork).toHaveBeenCalledWith(
        { kind: 'diff', id: 'diff_1' },
        RunnerId.of('runner_2'),
        NOW,
      );
      expect(git.call).toHaveBeenCalledWith(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/widgets'),
        call,
      );
    });

    it('allows no repository the task’s line does not work', async () => {
      const { service, git } = carrying(null, task(), undefined, DIFF_OF_TASK);

      await expect(
        service.carry('diff_1', 'runner_2', 'other', 'git-upload-pack', call),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });

    it('allows a push diff no other repository of the task’s line', async () => {
      const { service, git } = carrying(
        null,
        task(),
        ['acme/widgets', 'acme/docs'],
        DIFF_OF_TASK,
      );

      await expect(
        service.carry('diff_1', 'runner_2', 'docs', 'git-upload-pack', call),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });

    it('lets the check of a stack a push made read its repository and no other of the task’s line', async () => {
      const { service, git } = carrying(
        null,
        task(),
        ['acme/widgets', 'acme/docs'],
        DIFF_OF_TASK,
        { kind: 'check', id: 'stack_1' },
      );

      await expect(
        service.carry('stack_1', 'runner_2', 'docs', 'git-upload-pack', call),
      ).resolves.toBeNull();
      await service.carry(
        'stack_1',
        'runner_2',
        'widgets',
        'git-upload-pack',
        call,
      );

      expect(git.call).toHaveBeenCalledTimes(1);
      expect(git.call).toHaveBeenCalledWith(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/widgets'),
        call,
      );
    });

    it('allows no repository when the lease names one that is no repository name', async () => {
      const { service, git } = carrying(null, task(), undefined, {
        ...DIFF_OF_TASK,
        repository: 'not a/name',
      });

      await expect(
        service.carry('diff_1', 'runner_2', 'widgets', 'git-upload-pack', call),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });

    it('says nothing to carry once the task is gone', async () => {
      const { service, git } = carrying(null, null, undefined, DIFF_OF_TASK);

      await expect(
        service.carry('diff_1', 'runner_2', 'widgets', 'git-upload-pack', call),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });

    it('says nothing to carry for leased work of no run and no task', async () => {
      const { service, git } = carrying(null, task(), undefined, {
        runId: null,
        taskId: null,
        repository: null,
      });

      await expect(
        service.carry('diff_1', 'runner_2', 'widgets', 'git-upload-pack', call),
      ).resolves.toBeNull();
      expect(git.call).not.toHaveBeenCalled();
    });

    it('is never let near a push', async () => {
      const { service, git, checks } = carrying(
        null,
        task(),
        undefined,
        DIFF_OF_TASK,
      );

      await expect(
        service.carry(
          'diff_1',
          'runner_2',
          'widgets',
          'git-receive-pack',
          call,
        ),
      ).rejects.toMatchObject({ kind: 'not-found' });
      expect(checks.leasedWork).not.toHaveBeenCalled();
      expect(git.call).not.toHaveBeenCalled();
    });
  });

  describe('a runner whose lease is on other work', () => {
    it('asks for no check access when it leases a run', async () => {
      const { service, git, checks } = carrying(
        null,
        task(),
        undefined,
        DIFF_OF_TASK,
        { kind: 'run', id: 'diff_1' },
      );

      await expect(
        service.carry('diff_1', 'runner_2', 'widgets', 'git-upload-pack', call),
      ).rejects.toMatchObject({ kind: 'not-found' });
      expect(checks.leasedWork).not.toHaveBeenCalled();
      expect(git.call).not.toHaveBeenCalled();
    });

    it('asks for no check access when it leases a check of another stack, and says it does not lease this work', async () => {
      const { service, git, checks } = carrying(
        null,
        task(),
        undefined,
        DIFF_OF_TASK,
        { kind: 'check', id: 'stack_9' },
      );

      await expect(
        service.carry('diff_1', 'runner_2', 'widgets', 'git-upload-pack', call),
      ).rejects.toMatchObject({
        kind: 'conflict',
        message: 'This runner does not hold the lease on diff_1.',
      });
      expect(checks.leasedWork).not.toHaveBeenCalled();
      expect(git.call).not.toHaveBeenCalled();
    });

    it('says it does not lease the push diff once the lease the runner holds is no longer confirmed', async () => {
      const { service, git, checks } = carrying(null, task(), undefined, null, {
        kind: 'diff',
        id: 'diff_1',
      });

      await expect(
        service.carry('diff_1', 'runner_2', 'widgets', 'git-upload-pack', call),
      ).rejects.toMatchObject({
        kind: 'conflict',
        message: 'This runner does not hold the lease on diff_1.',
      });
      expect(checks.leasedWork).toHaveBeenCalledWith(
        { kind: 'diff', id: 'diff_1' },
        RunnerId.of('runner_2'),
        NOW,
      );
      expect(git.call).not.toHaveBeenCalled();
    });

    it('asks for no check access when it leases nothing', async () => {
      const { service, git, checks } = carrying(
        null,
        task(),
        undefined,
        DIFF_OF_TASK,
        null,
      );

      await expect(
        service.carry('diff_1', 'runner_2', 'widgets', 'git-upload-pack', call),
      ).rejects.toMatchObject({ kind: 'not-found' });
      expect(checks.leasedWork).not.toHaveBeenCalled();
      expect(git.call).not.toHaveBeenCalled();
    });
  });
});
