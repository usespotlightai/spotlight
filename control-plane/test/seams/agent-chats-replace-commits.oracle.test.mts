// An agent has the same branch in several chats, each with its own copy. Whose commits may a push replace?
//
//   a question's run pushes, then the main chat with --force        // → no: its copy can be older than that push
//   ... the main chat pushes on top of it, and then with --force    // → yes, the last commit is its own
//   a hook stops the push of the question's run                     // → yes, that commit is on no branch
//   a person pushes last                                            // → yes, as before there were such threads
//   the branch is deleted and made again                            // → a new branch has nothing to replace
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { ChatRunWork } from '@work/application/services/chat-run-work';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { tracesOver } from '@work/application/services/run-traces.fake-spec';
import { defaultBranchIs } from '@work/application/services/run-works.fake-spec';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

import { type ChatName, chatNamed, NOW, WEB } from './agent-chats-at-once';
import { noting, saying, seen, upToFourSteps } from './histories';

const NAMES = [
  'main',
  'question',
  'other question',
  'talk',
  'private',
] as const satisfies readonly ChatName[];

const ACTS = [
  'pushes on top',
  'forces',
  // Spotlight lets it go, and a hook of the team or GitHub stops it.
  'is stopped by a hook',
  // Its run is over, and the next one begins.
  'starts over',
] as const;

type Name = (typeof NAMES)[number];

type Step =
  | { readonly chat: Name; readonly act: (typeof ACTS)[number] }
  | {
      readonly chat: null;
      readonly act: 'a person pushes' | 'the branch is deleted';
    };

const STEPS: readonly Step[] = [
  ...NAMES.flatMap((chat) => ACTS.map((act) => ({ chat, act }))),
  { chat: null, act: 'a person pushes' },
  { chat: null, act: 'the branch is deleted' },
];

// ---- What must become of it ----

type Answer = 'goes' | 'replaces commits' | 'another run has it' | '';

interface World {
  // Who pushed the last commit of the branch. Null where there is no branch.
  readonly head: Name | 'a person' | null;
  // Whose run has the branch, of the chats that share it.
  readonly has: Name | null;
  readonly last: Answer;
}

const BEFORE: World = { head: null, has: null, last: '' };

const SHARING: readonly (string | null)[] = [
  'main',
  'question',
  'other question',
];

const answerTo = (world: World, chat: Name, forces: boolean): Answer => {
  if (!SHARING.includes(chat)) {
    return 'goes';
  }

  if (forces && SHARING.includes(world.head) && world.head !== chat) {
    return 'replaces commits';
  }

  return world.has && world.has !== chat ? 'another run has it' : 'goes';
};

const after = (world: World, { chat, act }: Step): World => {
  switch (act) {
    case 'a person pushes':
      return { ...world, head: 'a person', last: '' };
    case 'the branch is deleted':
      return { ...world, head: null, last: '' };
    case 'starts over':
      return { ...world, has: world.has === chat ? null : world.has, last: '' };
    case 'pushes on top':
    case 'forces':
    case 'is stopped by a hook': {
      const last = answerTo(world, chat, act === 'forces');

      return last === 'goes'
        ? {
            head: act === 'is stopped by a hook' ? world.head : chat,
            has: SHARING.includes(chat) ? chat : world.has,
            last,
          }
        : { ...world, last };
    }
  }
};

const owed = (steps: readonly Step[]): readonly Answer[] => {
  let world = BEFORE;

  return steps.map((step) => {
    world = after(world, step);

    return world.last;
  });
};

// ---- What becomes of it ----

const NONE = '0'.repeat(40);

const lived = async (steps: readonly Step[]): Promise<readonly string[]> => {
  let made = 0;
  let head = NONE;
  const chats = new Map<string, Chat>(
    NAMES.map((name) => [name, chatNamed(name, `${name} run 0`)]),
  );
  const standIns = standInsAmong(() => chats.values());
  const commit = (): string => (++made).toString(16).padStart(40, '0');
  const answers: string[] = [];

  for (const { chat: name, act } of steps) {
    if (name === null) {
      head = act === 'a person pushes' ? commit() : NONE;
      answers.push('');
      continue;
    }

    if (act === 'starts over') {
      chats.set(name, chatNamed(name, `${name} run ${++made}`));
      answers.push('');
      continue;
    }

    const chat = present(chats.get(name));
    const to = commit();
    const refusal = await new ChatRunWork(
      partial<LeasedRunFacts>({ runId: present(chat.currentRunId) }),
      chat,
      partial<ChatRepository>({}),
      partial<TaskRepository>({ onBranch: async () => null }),
      defaultBranchIs('main'),
      { now: () => NOW, sleep: async () => {} },
      tracesOver(),
      standIns,
    ).pushRefusal(WEB, [
      RefUpdate.of({
        ref: 'refs/heads/fix/retries',
        from: head,
        to,
        rewrites: act === 'forces',
      }),
    ]);

    if (refusal === null && act !== 'is stopped by a hook') {
      head = to;
    }

    answers.push(
      refusal === null
        ? 'goes'
        : refusal.includes('replaces commits on')
          ? 'replaces commits'
          : refusal.includes('Another run of yours has')
            ? 'another run has it'
            : refusal,
    );
  }

  return answers;
};

oracleProperty({
  id: 'agent-chats-replace-commits',
  law: {
    statement:
      'In the main chat of an agent and its threads for questions, a push may not replace a commit that another one of these chats pushed. It may replace its own, also in a later run, and it may always add commits on top. A commit that never reached the branch, a commit of a person, and a branch that is made again stop no push. Each other chat is held back by none of this, and holds back nobody.',
    authority:
      "ChatPush.refusal: 'This chat can still have the branch as it was before that commit.' MainChatsPort.recordCommit: 'Also when a hook or GitHub then refuses the push: such a commit never becomes the head, so no push replaces it.' RefUpdate.replaced: 'The commit that the branch leaves for one that is not built on it.' MainChatStandIns.replacedFrom: 'Null for each chat that shares its branches with no other.'",
    limits:
      'One branch in one repository, a branch that no task follows, and a runner that can tell which pushes only add commits. That the record is gone after 30 days, and the ways to write a repository, are not here.',
  },
  owns: [
    'src/contexts/work/domain/services/chat-push.ts#ChatPush.refusal',
    'src/contexts/work/domain/value-objects/ref-update.vo.ts#RefUpdate.replaced',
    'src/contexts/work/application/services/main-chat-stand-ins.service.ts#MainChatStandIns.replacedFrom',
    'src/contexts/work/application/services/main-chat-stand-ins.service.ts#MainChatStandIns.takenBranch',
  ],
  histories: upToFourSteps(STEPS, BEFORE, after),
  label: (steps) =>
    steps.map(({ chat, act }) => (chat ? `${chat} ${act}` : act)).join(', ') ||
    'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: owed,
  driver: noting(async (steps, observe) => {
    observe('answers', await lived(steps));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'no push replaces commits of another chat',
      seen(observations, 'answers'),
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
      law: 'no push replaces commits of another chat',
      history: { enumerated: 0 },
      corrupt: saying('answers', ['goes']),
    },
  ],
});
