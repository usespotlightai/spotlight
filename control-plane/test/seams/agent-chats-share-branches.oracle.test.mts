// An agent works in several chats at once, and all of them want the same branch.
//
//   the main chat opens the pull request, a question's run pushes to it   // → it may, as if it were the main chat
//   a question's run opens it, a person's run in the main chat pushes     // → it may, once the question's run pushed nothing or is over
//   the main chat pushes, then a question's run                           // → the question's run has to try again later
//   a thread that a person started pushes to it                           // → no, the branch belongs to another task
//   the line takes the task over, and a question's run pushes             // → no, it was handed to the line
import type {
  OpenedPullRequestDto,
  PullRequestPort,
} from '@github/application/ports/pull-request.port';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ChatPullRequestToolUse } from '@work/application/services/chat-pull-request.tool-use';
import { ChatRunWork } from '@work/application/services/chat-run-work';
import type { CreateTask } from '@work/application/services/create-task';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import type { PullRequestOpeningHook } from '@work/application/services/pull-request-opening-hook';
import { defaultBranchIs } from '@work/application/services/run-works.fake-spec';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { PULL_REQUEST } from '@work/domain/value-objects/built-in-tools';
import {
  lineMapOf,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

import {
  ANN,
  type ChatName,
  CHATS,
  chatNamed,
  NOW,
  TEAM,
  WEB,
  WORKSPACE,
} from './agent-chats-at-once';
import { noting, saying, seen, upToFourSteps } from './histories';

const ACTS = ['pushes', 'opens', 'starts over'] as const;

type Step =
  | { readonly chat: ChatName; readonly act: (typeof ACTS)[number] }
  | { readonly chat: null; readonly act: 'the line takes the task over' };

const STEPS: readonly Step[] = [
  ...CHATS.flatMap((chat) => ACTS.map((act) => ({ chat, act }))),
  { chat: null, act: 'the line takes the task over' },
];

// ---- What must become of it ----

type Answer =
  | 'goes'
  | 'another task'
  | 'handed to the line'
  | 'text from outside'
  | 'another run pushed first'
  | '';

interface World {
  // Whose the task of the branch is, and whether that chat still has it.
  readonly task: { readonly of: string; readonly held: boolean } | null;
  // The chat whose run pushed to the branch, as far as others have to wait for it.
  readonly pushing: ChatName | null;
  readonly last: Answer;
}

const BEFORE: World = { task: null, pushing: null, last: '' };

/** The main chat and the threads for questions are one. Each other chat is by itself. */
const ownerOf = (chat: ChatName): string =>
  chat === 'question' || chat === 'other question' ? 'main' : chat;

const mayUse = (chat: ChatName, { task }: World): Answer => {
  if (!task) {
    return 'goes';
  }

  if (task.of !== ownerOf(chat)) {
    return 'another task';
  }

  return task.held ? 'goes' : 'handed to the line';
};

const afterPush = (world: World, chat: ChatName): World => {
  const may = mayUse(chat, world);

  // It only goes on with a pull request of its own.
  if (chat === 'outside' && !(world.task && may === 'goes')) {
    return { ...world, last: 'text from outside' };
  }

  if (may !== 'goes' || ownerOf(chat) !== 'main') {
    return { ...world, last: may };
  }

  return world.pushing && world.pushing !== chat
    ? { ...world, last: 'another run pushed first' }
    : { ...world, pushing: chat, last: 'goes' };
};

const after = (world: World, { chat, act }: Step): World => {
  switch (act) {
    case 'the line takes the task over':
      return {
        ...world,
        task: world.task && { ...world.task, held: false },
        last: '',
      };
    case 'starts over':
      return {
        ...world,
        pushing: world.pushing === chat ? null : world.pushing,
        last: '',
      };
    case 'opens':
      return {
        ...world,
        task: world.task ?? { of: ownerOf(chat), held: true },
        last: mayUse(chat, world),
      };
    case 'pushes':
      return afterPush(world, chat);
  }
};

interface Outcome {
  readonly answers: readonly Answer[];
  // The chat that hears of the pull request while the task is on hold for it.
  readonly heldFor: string | null;
  // Where the agent is told that it hears of it, each time that it opens the pull request.
  readonly hearsIn: readonly ('here' | 'the main chat')[];
}

const owed = (steps: readonly Step[]): Outcome => {
  let world = BEFORE;
  const answers: Answer[] = [];

  for (const step of steps) {
    world = after(world, step);
    answers.push(world.last);
  }

  return {
    answers,
    heldFor: world.task?.held ? world.task.of : null,
    hearsIn: steps.flatMap(({ chat, act }, at) =>
      act === 'opens' && answers[at] === 'goes'
        ? [ownerOf(chat) === chat ? 'here' : 'the main chat']
        : [],
    ),
  };
};

// ---- What becomes of it ----

const stationAt = (
  key: string,
  position: number,
  more: Partial<Parameters<typeof stationOf>[0]>,
) =>
  stationOf({
    id: StationId.of(`station_${key}`),
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    ...more,
  });

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  workspaceId: WORKSPACE,
  teamId: TEAM,
  repositories: [repositoryOf(WEB)],
  stations: [
    stationAt('backlog', 0, { kind: 'backlog' }),
    stationAt('ship', 1, {
      harness: HarnessId.of('dev'),
      tools: [PULL_REQUEST],
    }),
    stationAt('completed', 2, { kind: 'completed' }),
  ],
});

const BRANCH = 'fix/retries';

const PUSH = RefUpdate.of({
  ref: `refs/heads/${BRANCH}`,
  from: 'a'.repeat(40),
  to: 'c'.repeat(40),
});

const WORDS: readonly (readonly [RegExp, Answer])[] = [
  [/belongs to another task/, 'another task'],
  [/was handed to the line/, 'handed to the line'],
  [/from outside/, 'text from outside'],
  [/in another conversation right now/, 'another run pushed first'],
];

const readIn = (refusal: string): string =>
  WORDS.find(([words]) => words.test(refusal))?.[1] ?? refusal;

const lived = async (steps: readonly Step[]) => {
  const chats = new Map<string, Chat>(
    CHATS.map((name) => [name, chatNamed(name, `${name} run 0`)]),
  );
  const known = partial<ChatRepository>({
    find: async (id) => chats.get(id.value) ?? null,
    save: async (chat) => {
      chats.set(chat.id.value, chat);
    },
  });
  const standIns = standInsAmong(() => chats.values(), new InMemoryEffects());
  const settings = defaultBranchIs('main');
  const clock = { now: () => NOW, sleep: async () => {} };
  let task: Task | null = null;
  let made = 0;
  const keep = async (each: Task): Promise<void> => {
    task = each;
  };
  const tasks = partial<TaskRepository>({
    find: async () => task,
    onBranch: async () => task,
    save: keep,
  });
  const over = async (): Promise<void> => {};
  const opening = new ChatPullRequestToolUse(
    known,
    tasks,
    partial<LineMapsPort>({ ofTeam: async () => [LINE] }),
    { placementsAt: async () => [] },
    partial<WorkAccess>({ membersOf: async () => TeamMembers.of([ANN]) }),
    partial<CreateTask>({
      create: async (created: { task: Task }) => {
        await keep(created.task);

        return created.task;
      },
    }),
    partial<PullRequestPort>({
      changedOn: async () => ({ paths: ['retries.ts'], complete: true }),
      open: async () =>
        partial<OpenedPullRequestDto>({
          url: 'https://github.com/acme/web/pull/7',
        }),
    }),
    partial<PullRequestOpeningHook>({
      allows: async () => over,
      allowsNew: async () => over,
    }),
    { inTransaction: (work) => work() },
    settings,
    { generate: () => `id_${++made}` },
    clock,
    standIns,
  );

  const hearsIn: string[] = [];

  const answerTo = async ({ chat: name, act }: Step): Promise<string> => {
    if (name === null) {
      task = task?.openHold
        ? task.resumeLine({
            by: ANN,
            line: LINE,
            next: 'continue',
            to: null,
            rank: null,
            verdict: null,
            summary: null,
            turnHeads: [],
            at: NOW,
          })
        : task;

      return '';
    }

    const chat = chats.get(name);
    const runId = chat?.currentRunId;

    if (!chat || !runId) {
      throw new Error(`${name} has no run`);
    }

    if (act === 'starts over') {
      chats.set(name, chatNamed(name, `${name} run ${++made}`));

      return '';
    }

    if (act === 'pushes') {
      const refusal = await new ChatRunWork(
        partial<LeasedRunFacts>({ runId }),
        chat,
        known,
        tasks,
        settings,
        clock,
        standIns,
      ).pushRefusal(WEB, [PUSH]);

      return refusal === null ? 'goes' : readIn(refusal);
    }

    try {
      const answer = await opening.call(
        {
          kind: 'chat',
          runId,
          workspaceId: WORKSPACE,
          chatId: chat.id,
          teamId: TEAM,
          requester: null,
          approver: ANN,
        },
        ToolInputs.of({ branch: BRANCH, title: 'Back off' }),
      );
      const words = JSON.stringify(answer);

      hearsIn.push(
        words.includes('you hear about it in your main conversation')
          ? 'the main chat'
          : words.includes('you hear about it here')
            ? 'here'
            : words,
      );

      return 'goes';
    } catch (error) {
      if (error instanceof InvalidChatTransitionError) {
        return readIn(error.message);
      }

      throw error;
    }
  };

  const answers: string[] = [];

  for (const step of steps) {
    answers.push(await answerTo(step));
  }

  const last = task as Task | null;

  return {
    answers,
    heldFor: last?.openHold?.chat?.value ?? null,
    hearsIn,
  };
};

oracleProperty({
  id: 'agent-chats-share-branches',
  law: {
    statement:
      'A thread for a question of a task may push to the branches of its agent’s main chat and open their pull requests, and the main chat may do so with those of the thread: the task is on hold for the main chat either way. Each other chat has only its own. Once a run in the main chat or in such a thread pushed to a branch, no other run there may push to it before that run is over.',
    authority:
      "ChatScope.standsInForMain: 'it may do there what it may do in the main chat, with the same branches and pull requests'. MainChatStandIns: 'what one of them holds, the other one holds too' and 'another run for the same main chat pushed to and may still be working on'. ChatRefused, for each other chat: 'belongs to another task'.",
    limits:
      'One agent with six chats, one branch, one repository and one person who approved each pull request. One thing happens at a time; that two pushes at the same moment take turns is a matter of the database tests. Which pushes hooks stop is not here.',
  },
  owns: [
    'src/contexts/work/application/services/main-chat-stand-ins.service.ts#MainChatStandIns.holderOf',
    'src/contexts/work/application/services/main-chat-stand-ins.service.ts#MainChatStandIns.takenBranch',
    'src/contexts/work/application/services/chat-run-work.ts#ChatRunWork.pushRefusal',
    'src/contexts/work/application/services/chat-pull-request.tool-use.ts#ChatPullRequestToolUse.call',
  ],
  histories: upToFourSteps(STEPS, BEFORE, after),
  label: (steps) =>
    steps.map(({ chat, act }) => (chat ? `${chat} ${act}` : act)).join(', ') ||
    'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: owed,
  driver: noting(async (steps, observe) => {
    observe('outcome', await lived(steps));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'the main chat and its question threads are one',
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
      name: 'a push goes that nobody made',
      law: 'the main chat and its question threads are one',
      history: { enumerated: 0 },
      corrupt: saying('outcome', {
        answers: ['goes'],
        heldFor: null,
        hearsIn: [],
      }),
    },
  ],
});
