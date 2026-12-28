// A run of a task pushes, and Spotlight carries it to GitHub and keeps the commit that the task's branch then has.
//
//   the run pushes its branch, and GitHub takes it              // → the commit is kept
//   GitHub's report is lost, and 2 seconds later the branch is there  // → kept as well
//   the branch was there already before the push                // → not kept, as this push did not do it
import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import type { GitCall } from '@github/application/ports/repository-git.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { ReceivePackPort } from '@work/application/ports/receive-pack.port';
import { aTaskDispatch } from '@work/application/services/run-works.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

import { aTaskOf, carrying, RUN, RUNNER, START } from './git-calls';
import { noting, saying, seen, sequences } from './histories';

const NONE = '0'.repeat(40);
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const THEIRS = 'c'.repeat(40);

const PUSHES = {
  'on top of its branch': ['own', OLD, NEW, false],
  'over its branch': ['own', OLD, NEW, true],
  'its branch, for the first time': ['own', NONE, NEW, false],
  'away with its branch': ['own', OLD, NONE, false],
  'on top of main': ['refs/heads/main', OLD, NEW, false],
  'a tag': ['refs/tags/v1', NONE, NEW, false],
} as const;

type PushName = keyof typeof PUSHES;

// What Spotlight knows of the branch: nothing, or the last commit that a run pushed, and whether it was on top of what others did.
const KNOWN = [
  'nothing',
  'the old commit',
  'the old commit, on top of others',
  'another commit',
] as const;

const ANSWERS = [
  'taken',
  'not taken',
  'taken, but the report is lost',
  'no answer',
  'an error',
] as const;

// What a reading of the branch finds.
const READINGS = ['old', 'new', 'theirs', 'none', 'unreadable'] as const;

type Reading = (typeof READINGS)[number];

interface History {
  readonly known: (typeof KNOWN)[number];
  readonly pushes: readonly PushName[];
  readonly answer: (typeof ANSWERS)[number];
  readonly before: Reading;
  // At once, after 2 seconds, and after 4.
  readonly later: readonly Reading[];
  readonly isTaskChangedMeanwhile: boolean;
}

const NAMES: readonly PushName[] = [
  'on top of its branch',
  'over its branch',
  'its branch, for the first time',
  'away with its branch',
  'on top of main',
  'a tag',
];

const histories: readonly History[] = [
  ...KNOWN.flatMap((known) =>
    sequences(NAMES, 2)
      .filter((pushes) => pushes.length > 0 && pushes[0] !== pushes[1])
      .flatMap((pushes) =>
        ANSWERS.flatMap((answer) =>
          [false, true].map((isTaskChangedMeanwhile) => ({
            known,
            pushes,
            answer,
            before: 'old' as const,
            later: ['new', 'new', 'new'] as const,
            isTaskChangedMeanwhile,
          })),
        ),
      ),
  ),
  ...(
    ['on top of its branch', 'its branch, for the first time'] as const
  ).flatMap((push) =>
    (['taken, but the report is lost', 'no answer', 'taken'] as const).flatMap(
      (answer) =>
        READINGS.flatMap((before) =>
          sequences(READINGS, 3)
            .filter((later) => later.length === 3)
            .map((later) => ({
              known: 'nothing' as const,
              pushes: [push],
              answer,
              before,
              later,
              isTaskChangedMeanwhile: false,
            })),
        ),
    ),
  ),
];

interface Kept {
  readonly commit: string;
  readonly isOnTopOfOthers: boolean;
}

const knownIn = (known: History['known']): Kept | null => {
  switch (known) {
    case 'nothing':
      return null;
    case 'the old commit':
      return { commit: OLD, isOnTopOfOthers: false };
    case 'the old commit, on top of others':
      return { commit: OLD, isOnTopOfOthers: true };
    case 'another commit':
      return { commit: THEIRS, isOnTopOfOthers: false };
  }
};

const SHAS: Readonly<Record<Reading, string | null>> = {
  old: OLD,
  new: NEW,
  theirs: THEIRS,
  none: null,
  unreadable: null,
};

const owed = (history: History) => {
  const { pushes, answer, before, later } = history;
  const known = knownIn(history.known);
  const isMayReplace = known?.commit === OLD && !known.isOnTopOfOthers;
  const isAllowed = pushes.every(
    (each) =>
      each === 'on top of its branch' ||
      each === 'its branch, for the first time' ||
      (each === 'over its branch' && isMayReplace),
  );

  if (!isAllowed) {
    return { says: 'refused', pushed: 0, kept: known, warns: false };
  }
  const keeping = (each: PushName | undefined): Kept | null =>
    each === undefined
      ? known
      : {
          commit: NEW,
          // Its own commits only, if it made the branch or pushed on its own last one.
          isOnTopOfOthers:
            each !== 'its branch, for the first time' && !isMayReplace,
        };
  const says = answer === 'no answer' ? 502 : answer === 'an error' ? 500 : 200;

  if (answer === 'taken') {
    return {
      says,
      pushed: 1,
      kept: keeping(pushes[pushes.length - 1]),
      warns: false,
    };
  }
  if (answer === 'not taken' || answer === 'an error') {
    return { says, pushed: 1, kept: known, warns: false };
  }
  // Only a branch that stood where the push began, and then where it ended, was moved by it.
  const proven = pushes.filter(
    (each) =>
      before !== 'unreadable' &&
      (SHAS[before] ?? NONE) === PUSHES[each][1] &&
      later.includes('new'),
  );

  return {
    says,
    pushed: 1,
    kept: keeping(proven[proven.length - 1]),
    warns:
      before === 'unreadable' || later.every((each) => each === 'unreadable'),
  };
};

const WEB = Repository.of('acme/web');

const HEADS: GitCall = {
  method: 'GET',
  path: '/info/refs',
  search: '?service=git-receive-pack',
  headers: {},
  body: null,
};
const PUSH: GitCall = {
  method: 'POST',
  path: '/git-receive-pack',
  search: '',
  headers: {},
  body: null,
};
// The same push, as the port read it.
const READ: GitCall = { ...PUSH, headers: { read: 'yes' } };

const begun = (known: History['known']): Task => {
  const task = aTaskOf('delivery');
  const own = `refs/heads/${task.branch.value}`;
  const kept = knownIn(known);

  return kept
    ? task.pushedTo(
        WEB,
        [
          RefUpdate.of({
            ref: own,
            from: kept.isOnTopOfOthers ? THEIRS : NONE,
            to: kept.commit,
          }),
        ],
        START,
      )
    : task;
};

const carried = async (history: History) => {
  let stored = begun(history.known);
  let isChangedMeanwhile = history.isTaskChangedMeanwhile;
  let slept = 0;
  let pushed = 0;
  let isReadBefore = false;
  let warns = false;
  const own = `refs/heads/${stored.branch.value}`;
  const updates = history.pushes.map((each) => {
    const [ref, from, to, rewrites] = PUSHES[each];

    return RefUpdate.of({ ref: ref === 'own' ? own : ref, from, to, rewrites });
  });

  const readingNow = (): Reading => {
    if (!isReadBefore) {
      isReadBefore = true;

      return history.before;
    }

    // After that the commit is there, though too late.
    return itemAt(history.later, slept / 2000) ?? 'new';
  };
  const receivePack: ReceivePackPort = {
    read: async () => ({
      kind: 'read',
      push: {
        updates,
        call: READ,
        headsCall: HEADS,
        refused: async () => ({
          status: 200,
          headers: { said: 'refused' },
          body: null,
        }),
        reported: (answer, outcome) => ({
          ...answer,
          body: {
            async *[Symbol.asyncIterator]() {
              yield new Uint8Array();

              await (history.answer === 'taken, but the report is lost' ||
              history.answer === 'an error'
                ? outcome.unknown()
                : outcome.accepted(history.answer === 'taken' ? updates : []));
            },
          },
        }),
        heads: async ({ headers }) =>
          new Map(
            Object.entries(headers).map(
              ([ref, sha]) => [ref, CommitSha.of(sha)] as const,
            ),
          ),
      },
    }),
  };
  const service = carrying({
    dispatch: aTaskDispatch(
      RUN,
      TaskId.of('task_1'),
      StationId.of('delivery_build'),
    ),
    requested: 'task',
    tasks: partial<TaskRepository>({
      find: async ({ value }) => (value === 'task_1' ? stored : null),
      save: async (task) => {
        if (isChangedMeanwhile) {
          isChangedMeanwhile = false;
          stored = Task.rehydrate({ ...stored, version: stored.version + 1 });
        }
        if (task.version !== stored.version) {
          throw new TaskVersionConflictError(task.id.value);
        }
        stored = Task.rehydrate({ ...task, version: task.version + 1 });
      },
    }),
    held: { kind: 'run', id: 'run_1' },
    git: {
      call: async (_workspace, repository, call) => {
        if (!repository.equals(WEB)) {
          throw new Error('another repository');
        }
        if (call.path === HEADS.path && call.method === 'GET') {
          const reading = readingNow();

          if (reading === 'unreadable') {
            throw new GitHubUnansweredError('GET', new Error('timeout'));
          }
          const sha = SHAS[reading];

          return {
            status: 200,
            headers: sha === null ? {} : { [own]: sha },
            body: null,
          };
        }
        if (call.headers['read'] !== 'yes') {
          throw new Error('not the push that was read');
        }
        pushed += 1;

        if (history.answer === 'no answer') {
          throw new GitHubUnansweredError('POST', new Error('timeout'));
        }

        return {
          status: history.answer === 'an error' ? 500 : 200,
          headers: {},
          body: null,
        };
      },
    },
    receivePack,
    clock: {
      now: () => START,
      sleep: async (ms) => {
        slept += ms;
      },
    },
    logger: partial<LoggerPort>({
      warn: () => {
        warns = true;
      },
    }),
  });
  const answer = await service.carry(
    'run_1',
    RUNNER.value,
    'web',
    'git-receive-pack',
    PUSH,
  );

  for await (const _part of answer?.body ?? []) {
    // The report comes at the end of the answer.
  }
  // What goes on after the answer has nothing to wait for but itself.
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  const head = itemAt(stored.pushedHeads, 0);

  return {
    says: answer?.headers['said'] ?? answer?.status,
    pushed,
    kept:
      head?.isIn(WEB) && stored.pushedHeads.length === 1
        ? {
            commit: head.commit.value,
            isOnTopOfOthers: head.holdsOthersCommits,
          }
        : null,
    warns,
  };
};

oracleProperty({
  id: 'work-pushes-kept',
  law: {
    statement:
      'A run of a task pushes to the task’s branch and no other, never deletes it, and rewrites it only while it holds nothing but the task’s own commits; one push that breaks this keeps all that came with it from GitHub. Spotlight keeps the commit of a push that GitHub took. If GitHub’s report is lost, it looks at once, after 2 and after 4 seconds, and keeps the commit only if the branch stood where the push began and then stood where it ended. If it can’t read that, it keeps nothing and says so.',
    authority:
      "carry-git-call.service.ts: 'GitHub may have applied a push whose report was lost, perhaps only after a while. Keep each update whose ref moved from its `from` to its `to`.' ref-update.vo.ts: 'A head seen only after the push proves nothing, since someone else may have pushed it.' carry-git-call.service.spec.ts: 'refuses a task run’s push to the default branch without asking GitHub, and carries nothing'.",
    limits:
      'One task and one repository. The stand-in port has read the push and says what GitHub reported; how it reads them is not here. If someone else pushes the same commit between the two readings, Spotlight counts it as this push, as its spec says. Pushes of a chat are not here, nor is a server that stops while it still looks, nor a task that is deleted during its push.',
  },
  owns: [
    'src/contexts/work/application/services/carry-git-call.service.ts#CarryGitCall.carry',
    'src/contexts/work/application/services/task-run-work.ts#TaskRunWork.pushRefusal',
    'src/contexts/work/application/services/task-run-work.ts#TaskRunWork.pushed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pushRefusal',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pushedTo',
    'src/contexts/work/domain/value-objects/ref-update.vo.ts#RefUpdate.landedBetween',
  ],
  histories,
  label: (each) =>
    `known: ${each.known}; pushes ${each.pushes.join(' and ')}: ${each.answer}; the branch was ${each.before}, then ${each.later.join(', ')}${each.isTaskChangedMeanwhile ? '; the task changes meanwhile' : ''}`,
  model: owed,
  driver: noting(async (history: History, observe) => {
    observe('outcome', await carried(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'the commit that this push brought',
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
      name: 'nothing is said',
      law: 'the commit that this push brought',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
