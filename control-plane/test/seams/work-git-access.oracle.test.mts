// A runner asks Spotlight for a repository, with git, for the work that it says it does.
//
//   it runs run_1, and fetches api for it          // → carried, as the line of the task works api
//   it checks a stack of run_1, and pushes to web  // → refused
//   it runs run_1, and fetches docs for it         // → nothing, as no line of that run works it
import type { RepositoryGitPort } from '@github/application/ports/repository-git.port';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { ReceivePackPort } from '@work/application/ports/receive-pack.port';
import type { LeasedReviewWork } from '@work/application/ports/review-work-access.port';
import {
  aChatDispatch,
  aTaskDispatch,
} from '@work/application/services/run-works.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { trialOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';

import { aTaskOf, carrying, RUN, RUNNER, START } from './git-calls';
import { noting, saying, seen } from './histories';

const HOLDS = [
  'nothing',
  'the run',
  'a check of the run',
  'a check of a push of the task',
  'a diff of a push of the task',
  'a check whose lease ended',
] as const;

const ASKED_FOR = ['run_1', 'run_2', 'stack_1', 'diff_1'] as const;

const RUNS = [
  'of the task',
  'of the task, which moved on to another line',
  'of a chat',
  'of a replay',
] as const;

const REPOSITORIES = [
  'web',
  'WEB.git',
  'api',
  'docs',
  'secret',
  '../web',
] as const;

interface History {
  readonly holds: (typeof HOLDS)[number];
  readonly run: (typeof RUNS)[number];
  // Of review work, the one repository that it is about.
  readonly isAboutApi: boolean;
  readonly askedFor: (typeof ASKED_FOR)[number];
  readonly service: 'git-upload-pack' | 'git-receive-pack';
  readonly repository: (typeof REPOSITORIES)[number];
  readonly isConnected: boolean;
}

const histories: readonly History[] = HOLDS.flatMap((holds) =>
  RUNS.flatMap((run) =>
    (holds === 'nothing' || holds === 'the run'
      ? [false]
      : [false, true]
    ).flatMap((isAboutApi) =>
      ASKED_FOR.flatMap((askedFor) =>
        (['git-upload-pack', 'git-receive-pack'] as const).flatMap((service) =>
          REPOSITORIES.flatMap((repository) =>
            [true, false].map((isConnected) => ({
              holds,
              run,
              isAboutApi,
              askedFor,
              service,
              repository,
              isConnected,
            })),
          ),
        ),
      ),
    ),
  ),
);

const OF_ITS_LINE = ['web', 'api'];
const OF_THE_NEXT_LINE = ['web', 'docs'];

// Null when that name is none of a repository.
const plain = (name: string): string | null =>
  name.includes('/') ? null : name.toLowerCase().replace(/\.git$/, '');

// The repositories that the run works in, or that a check of it reads.
const ofTheRun = (
  run: History['run'],
  isReview: boolean,
): readonly string[] => {
  switch (run) {
    case 'of the task':
      return OF_ITS_LINE;
    case 'of the task, which moved on to another line':
      // The run is no longer the task's, though its stack is still checked.
      return isReview ? OF_ITS_LINE : [];
    case 'of a chat':
      return isReview ? [] : ['web'];
    case 'of a replay':
      return ['web'];
  }
};

const owed = (history: History): string => {
  const { holds, run, askedFor, repository, isAboutApi } = history;
  const pushes = history.service === 'git-receive-pack';
  const isReview = holds !== 'nothing' && holds !== 'the run';
  const held =
    holds === 'the run'
      ? 'run_1'
      : holds === 'a diff of a push of the task'
        ? 'diff_1'
        : holds === 'nothing' || holds === 'a check whose lease ended'
          ? null
          : 'stack_1';

  // Work on a review reads, and never pushes.
  if (held !== askedFor || (pushes && (isReview || run === 'of a replay'))) {
    return 'refused';
  }
  const theirs =
    holds === 'a check of a push of the task' ||
    holds === 'a diff of a push of the task'
      ? run === 'of the task, which moved on to another line'
        ? OF_THE_NEXT_LINE
        : OF_ITS_LINE
      : ofTheRun(run, isReview);
  // A chat and a replay name theirs as they checked them out, letter for letter.
  const isExact =
    (run === 'of a chat' && holds === 'the run') ||
    (run === 'of a replay' &&
      (holds === 'the run' || holds === 'a check of the run'));
  const name = isExact ? repository : plain(repository);

  return name !== null &&
    theirs.includes(name) &&
    (!isAboutApi || name === 'api') &&
    history.isConnected
    ? `carried to acme/${name} of ws_1`
    : 'nothing';
};

const CHAT = Chat.start({
  agent: AgentId.of('agent_juno'),
  lines: [],
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  startedBy: UserId.of('user_ann'),
  harness: HarnessId.of('dev'),
  repositories: [Repository.of('acme/web')],
  body: ChatMessageBody.of('Plan the queue.'),
  now: START,
  newId: () => 'chat_1',
});

const REPLAY = Dispatch.trialOrdered({
  order: trialOrderOf(RUN),
  id: RUN,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: null,
  subject: {
    kind: 'trial',
    basedOn: RunId.of('run_0'),
    taskId: TaskId.of('task_1'),
    stationId: StationId.of('delivery_build'),
    asOf: START,
    repositories: [{ path: 'web', repository: Repository.of('acme/web') }],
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
  now: START,
});

const dispatchOf = (run: History['run']): Dispatch => {
  switch (run) {
    case 'of a chat':
      return aChatDispatch(RUN, ChatId.of('chat_1'));
    case 'of a replay':
      return REPLAY;
    case 'of the task':
    case 'of the task, which moved on to another line':
      return aTaskDispatch(
        RUN,
        TaskId.of('task_1'),
        StationId.of('delivery_build'),
      );
  }
};

const heldIn = ({ holds }: History) => {
  switch (holds) {
    case 'nothing':
      return null;
    case 'the run':
      return { kind: 'run', id: 'run_1' } as const;
    case 'a diff of a push of the task':
      return { kind: 'diff', id: 'diff_1' } as const;
    case 'a check of the run':
    case 'a check of a push of the task':
    case 'a check whose lease ended':
      return { kind: 'check', id: 'stack_1' } as const;
  }
};

const reviewOf = ({ holds, isAboutApi }: History): LeasedReviewWork | null => {
  const repository = isAboutApi ? 'api' : null;

  switch (holds) {
    case 'a check of the run':
      return { runId: RUN, taskId: null, repository };
    case 'a check of a push of the task':
    case 'a diff of a push of the task':
      return { runId: null, taskId: TaskId.of('task_1'), repository };
    case 'nothing':
    case 'the run':
    case 'a check whose lease ended':
      return null;
  }
};

oracleProperty({
  id: 'work-git-access',
  law: {
    statement:
      'Spotlight carries a git call only for the work that the runner holds at that moment, and only to a repository of that work: those of the line the task’s run works on, of the chat, or that the replay checked out. A runner that checks a stack or diffs a push may read them, only the one that its work is about, and never push; a replay never pushes either. Whoever holds other work is refused. A repository of nobody’s work, a run that its task let go, and a workspace without GitHub get nothing.',
    authority:
      "carry-git-call.service.spec.ts: 'carries the call to the line’s repository named at the door', 'rejects a runner that does not lease the run', 'carries nothing for a run its task detached', 'reads it even once the task has moved on', 'allows a push diff no other repository of the task’s line' and, for review work and replays, 'is never let near a push'.",
    limits:
      'One runner, one task, one chat and one workspace. The call only asks for the refs, so what a push may change is in work-pushes-kept. That another runner holds the work is in the ports, which answer for this runner only. A run that reviews a pull request, whose repository that is, is not here.',
  },
  owns: [
    'src/contexts/work/application/services/carry-git-call.service.ts#CarryGitCall.carry',
    'src/contexts/work/application/services/run-works.service.ts#RunWorks.repositoryForCheck',
    'src/contexts/work/application/services/run-works.service.ts#RunWorks.repositoryForTask',
    'src/contexts/work/domain/services/review-git-access.ts#ReviewGitAccess',
  ],
  histories,
  label: (each) =>
    `the runner holds ${each.holds}${each.isAboutApi ? ' about api' : ''}, the run is ${each.run}; ${each.service} of ${each.repository} for ${each.askedFor}${each.isConnected ? '' : ', without GitHub'}`,
  model: owed,
  driver: noting(async (history: History, observe) => {
    const carried: string[] = [];
    const git: RepositoryGitPort = {
      call: async (workspace, repository) => {
        carried.push(`carried to ${repository.value} of ${workspace.value}`);

        return { status: 200, headers: {}, body: null };
      },
    };
    const task = aTaskOf(
      history.run === 'of the task, which moved on to another line'
        ? 'docs'
        : 'delivery',
    );
    const service = carrying({
      dispatch: dispatchOf(history.run),
      requested:
        history.run === 'of a chat'
          ? 'chat'
          : history.run === 'of a replay'
            ? 'trial'
            : 'task',
      tasks: partial<TaskRepository>({
        find: async ({ value }) => (value === 'task_1' ? task : null),
      }),
      chat: CHAT,
      held: heldIn(history),
      reviewing: reviewOf(history),
      isConnected: history.isConnected,
      git,
      receivePack: partial<ReceivePackPort>({}),
      clock: { now: () => START, sleep: async () => {} },
      logger: partial<LoggerPort>({}),
    });
    const refused = await service
      .carry(
        history.askedFor,
        RUNNER.value,
        history.repository,
        history.service,
        {
          method: 'GET',
          path: '/info/refs',
          search: `?service=${history.service}`,
          headers: {},
          body: null,
        },
      )
      .then((answer) => (answer ? null : 'nothing'))
      .catch((error: unknown) => {
        // A refusal is an answer; anything else is a mistake.
        if (error instanceof ApplicationError) {
          return 'refused';
        }
        throw error;
      });

    observe(
      'outcome',
      [...carried, ...(refused === null ? [] : [refused])].join(', '),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'only the repositories of the work it holds',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a call is carried that should not be',
      law: 'only the repositories of the work it holds',
      history: { enumerated: 0 },
      corrupt: saying('outcome', 'carried to acme/web of ws_1'),
    },
  ],
});
