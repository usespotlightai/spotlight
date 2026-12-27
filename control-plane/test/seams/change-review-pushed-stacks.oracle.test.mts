// The change stack of a pull request, while people push commits to it, also back to one pushed before, and runners read
// what was pushed.
//
//   push b, a runner takes it, push c, push b again, it is read  // → the stack of b, and c is never read
//   push b, it is read, push c and b at once, unseen by each other  // → the stack of b
import type { WorkPort } from '@change-review/application/ports/work.port';
import type {
  GenerateChangeStack,
  PreparedStack,
} from '@change-review/application/services/generate-change-stack.service';
import { StackPushes } from '@change-review/application/services/stack-pushes.service';
import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { PushDiff } from '@change-review/domain/aggregates/push-diff.aggregate';
import { PushDiffRecorded } from '@change-review/domain/events/push-diff-recorded.event';
import { PushAlreadyWaitingError } from '@change-review/domain/exceptions/push-already-waiting.error';
import { PushDiffNotLeasedError } from '@change-review/domain/exceptions/push-diff-not-leased.error';
import { PushDiffVersionConflictError } from '@change-review/domain/exceptions/push-diff-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { PushDiffRepository } from '@change-review/domain/repositories/push-diff.repository';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const STEPS = [
  'push b',
  'push c',
  'pushed away and back, the way back heard last',
  'pushed away and back, the way back heard first',
  'a runner takes the oldest',
  'the first runner is done',
  'the last runner is done',
  'the first runner is done as b is pushed',
  'the leases run out',
  'a runner that lost its lease is done',
] as const;

type Step = (typeof STEPS)[number];

const PACES = ['a minute apart', 'within one second'] as const;

interface History {
  readonly pace: (typeof PACES)[number];
  readonly steps: readonly Step[];
}

const MOST_STEPS = 6;
const MOST_LOST = 2;

type Commit = 'a' | 'b' | 'c';

// What the steps need to know of before them: where the pull request is, and roughly how many runners there can be.
interface Sofar {
  readonly head: Commit;
  readonly pushes: number;
  readonly taken: number;
  readonly lost: number;
  readonly runOuts: number;
}

const BEGUN: Sofar = { head: 'a', pushes: 0, taken: 0, lost: 0, runOuts: 0 };

const after = (now: Sofar, step: Step): Sofar | null => {
  switch (step) {
    case 'push b':
      return now.head === 'b'
        ? null
        : { ...now, head: 'b', pushes: now.pushes + 1 };
    case 'push c':
      return now.head === 'c'
        ? null
        : { ...now, head: 'c', pushes: now.pushes + 1 };
    case 'pushed away and back, the way back heard last':
    case 'pushed away and back, the way back heard first':
      return now.head === 'a' ? null : { ...now, pushes: now.pushes + 2 };
    case 'a runner takes the oldest':
      return now.taken >= now.pushes ? null : { ...now, taken: now.taken + 1 };
    case 'the first runner is done':
    case 'the last runner is done':
      return now.taken === 0 ||
        (step === 'the last runner is done' && now.taken < 2)
        ? null
        : { ...now, taken: now.taken - 1, pushes: now.pushes - 1 };
    case 'the first runner is done as b is pushed':
      return now.taken === 0 || now.head === 'b'
        ? null
        : { ...now, head: 'b', taken: now.taken - 1 };
    case 'the leases run out':
      return now.taken === 0 || now.runOuts >= MOST_LOST
        ? null
        : { ...now, taken: 0, lost: now.taken, runOuts: now.runOuts + 1 };
    case 'a runner that lost its lease is done':
      return now.lost === 0 ? null : { ...now, lost: now.lost - 1 };
  }
};

const walks = (from: Sofar, most: number): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...STEPS.flatMap((step) => {
          const to = after(from, step);

          return to === null
            ? []
            : walks(to, most - 1).map((rest) => [step, ...rest]);
        }),
      ];

const histories: readonly History[] = walks(BEGUN, MOST_STEPS).flatMap(
  (steps) =>
    PACES.filter(
      (pace) =>
        pace === 'a minute apart' ||
        !steps.some((step) => step.startsWith('pushed away and back')),
    ).map((pace) => ({ pace, steps })),
);

const WORKSPACE = WorkspaceId.of('workspace_1');
const TASK = TaskId.of('task_1');
const PULL = 'https://github.com/acme/widgets/pull/7';
const TEN_MINUTES = 10 * 60_000;
const DIFF = Diff.of([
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
]);
const FACTS = StackFacts.of({ hunks: [], links: [], imports: [] });

const storedAgain = (diff: PushDiff): PushDiff =>
  PushDiff.rehydrate({
    id: diff.id,
    workspaceId: diff.workspaceId,
    taskId: diff.taskId,
    pullRequest: diff.pullRequest,
    repository: diff.repository,
    push: diff.push,
    placement: diff.placement,
    stage: diff.stage,
    recordedAt: diff.recordedAt,
    version: diff.version + 1,
  });

interface Reading {
  readonly diff: PushDiffId;
  readonly runner: RunnerId;
}

oracleProperty({
  id: 'change-review-pushed-stacks',
  law: {
    statement:
      'Once every push is heard and nothing waits to be read, the change stack that shows is of the commit pushed last, also when that one was pushed before, and also when a runner was reading it then. A runner that lost its lease changes nothing. Runners read at most as many diffs to the end as there were pushes, and take only the commit pushed last.',
    authority:
      "pushed-stacks.spec.ts: 'records a push of a commit the followed stack does not show', 'takes a push back to a commit stacked before', 'orders pushes within one second by when they arrived' and 'finds the diff of the commit that still waits, also before the push in between is heard of'. stack-pushes.service.spec.ts: 'records a push back to the commit on show while an earlier push still waits, so that one stacks nothing', 'lets the diff of a commit pushed back while its runner reads it be of the newer push, so that the one between is over' and 'turns away a runner without the lease, and says when no such diff exists'.",
    limits:
      'One pull request of one repository, two commits, at most six steps and two times that leases run out, so no diff is given up. Pushes are heard in the order they were made, or two at once that do not see each other. Two at once within one second are not in the histories: GitHub tells the time of a push to the second, so nothing tells which came last. Nor is an event that is delivered again: after two pushes within one second, the first one delivered again counts as the last, and the wrong commit ends on top. That runners take only the last commit is checked where no lease runs out and no two pushes are heard at once: a push whose runner is lost can be taken once more after it is over. Not a push by a bot, nor what the page shows before every push is read.',
  },
  owns: [
    'src/contexts/change-review/application/services/stack-pushes.service.ts#StackPushes.pushed',
    'src/contexts/change-review/application/services/stack-pushes.service.ts#StackPushes.supersedeEarlier',
    'src/contexts/change-review/application/services/stack-pushes.service.ts#StackPushes.diffed',
    'src/contexts/change-review/domain/services/pushed-stacks.ts#pushedBefore',
    'src/contexts/change-review/domain/services/pushed-stacks.ts#recordsPush',
    'src/contexts/change-review/domain/services/pushed-stacks.ts#pushStacking',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.pushedAgain',
  ],
  histories,
  label: ({ pace, steps }) => [`pushes ${pace}`, ...steps].join('; '),
  resolve: (history) => history,
  model: ({ steps }) => {
    const head = steps.reduce<Sofar>(
      (now, step) => after(now, step) ?? now,
      BEGUN,
    ).head;

    return { shown: head === 'a' ? 'the run' : head };
  },
  driver: noting(async ({ pace, steps }, observe) => {
    let time = Date.UTC(2026, 10, 16, 10);
    const now = () => new Date(time);
    const begun = now();
    const clock = { now, sleep: async () => undefined };
    const stacks: ChangeStack[] = [];
    const diffs = new Map<string, PushDiff>();
    const recorded: PushDiffId[] = [];
    let generated = 0;
    // What another server does between this one's read and its write.
    let meanwhile: (() => Promise<void>) | null = null;

    const others = async () => {
      const other = meanwhile;

      meanwhile = null;
      await other?.();
    };
    const keep = (diff: PushDiff) => {
      for (const event of diff.pullEvents()) {
        if (event instanceof PushDiffRecorded) {
          recorded.push(event.diffId);
        }
      }
      diffs.set(diff.id.value, storedAgain(diff));
    };
    const startStack = (origin: StackOrigin) => {
      const started = ChangeStack.startGeneration({
        id: ChangeStackId.of(`stack_${stacks.length}`),
        origin,
        taskId: TASK,
        teamOfRun: null,
        trial: false,
        checkouts: 1,
        workspaceId: WORKSPACE,
        owner: 'acme',
        repository: 'widgets',
        base: null,
        diff: DIFF,
        facts: FACTS,
        request: null,
        now: now(),
      });

      stacks.push(started);

      return started;
    };
    const task = {
      id: TASK,
      workspaceId: WORKSPACE,
      teamId: null,
      pullRequests: [PullRequestUrl.of(PULL)],
      openPullRequests: [PullRequestUrl.of(PULL)],
      reviewedPullRequest: null,
      reviewing: false,
      currentRunId: null,
      working: false,
    };
    const pushes = new StackPushes(
      partial<PushDiffRepository>({
        add: async (diff) => {
          await others();
          if (
            [...diffs.values()].some(
              (each) =>
                each.status === 'waiting' &&
                each.push.head.equals(diff.push.head),
            )
          ) {
            throw new PushAlreadyWaitingError(diff.push.head);
          }
          keep(diff);
        },
        save: async (diff) => {
          await others();
          if (diffs.get(diff.id.value)?.version !== diff.version) {
            throw new PushDiffVersionConflictError(diff.id);
          }
          keep(diff);
        },
        find: async (id) => diffs.get(id.value) ?? null,
        ofTask: async () => [...diffs.values()],
      }),
      partial<ChangeStackRepository>({ ofTask: async () => [...stacks] }),
      partial<WorkPort>({
        task: async () => task,
        taskWithPullRequest: async () => task,
        run: async () => null,
      }),
      partial<GenerateChangeStack>({
        prepare: async (source, input) =>
          partial<PreparedStack>({ source, input }),
        start: async (prepared) => startStack(prepared.source.origin),
      }),
      { stackingFor: (_taskId, work) => work() },
      { generate: () => `diff_${(generated += 1)}` },
      clock,
    );

    startStack(StackOrigin.run(RunId.of('run_1')));
    time += 1;

    let head: Commit = 'a';
    let pushed = 0;
    let read = 0;
    let changedByLate = false;
    let tookOlder = false;
    let reading: Reading[] = [];
    let lost: Reading[] = [];

    const heard = (commit: Commit, at: Date) =>
      pushes.pushed({
        workspaceId: WORKSPACE,
        pullRequest: PULL,
        head: commit.repeat(40),
        baseTip: 'a'.repeat(40),
        pushedBy: 'octocat',
        byBot: false,
        pushedAt: at,
      });
    // GitHub tells the time of a push to the second.
    const timeOfPush = () => {
      time += pace === 'a minute apart' ? 60_000 : 1;
      pushed += 1;

      return pace === 'a minute apart' ? now() : begun;
    };
    const push = async (commit: Commit) => {
      const at = timeOfPush();

      head = commit;
      await heard(commit, at);
    };
    const awayAndBack = async (last: 'the way back' | 'the way away') => {
      const back = head;
      const away = back === 'b' ? 'c' : 'b';
      const awayAt = timeOfPush();
      const backAt = timeOfPush();

      if (last === 'the way back') {
        meanwhile = () => heard(away, awayAt);
        await heard(back, backAt);
      } else {
        meanwhile = () => heard(back, backAt);
        await heard(away, awayAt);
      }
      await others();
    };
    const take = () => {
      const oldest = [...diffs.values()].find((each) =>
        each.claimableAt(now()),
      );

      if (oldest) {
        const runner = RunnerId.of(`runner_${(generated += 1)}`);

        keep(oldest.claimedFor(runner, RunnerOffer.none(), now()));
        reading.push({ diff: oldest.id, runner });
        tookOlder ||= oldest.push.head.value !== head.repeat(40);
      }

      return oldest !== undefined;
    };
    const report = ({ diff, runner }: Reading) =>
      pushes.diffed(diff.value, runner, { diff: '', base: 'a'.repeat(40) });
    const done = async (by: Reading | undefined) => {
      if (by) {
        reading = reading.filter((each) => each !== by);
        read += 1;
        await report(by);
      }
    };

    const step = async (next: Step | null): Promise<void> => {
      switch (next) {
        case null:
          break;
        case 'push b':
          await push('b');
          break;
        case 'push c':
          await push('c');
          break;
        case 'pushed away and back, the way back heard last':
          await awayAndBack('the way back');
          break;
        case 'pushed away and back, the way back heard first':
          await awayAndBack('the way away');
          break;
        case 'a runner takes the oldest':
          take();
          break;
        case 'the first runner is done':
          await done(reading[0]);
          break;
        case 'the last runner is done':
          await done(reading[reading.length - 1]);
          break;
        case 'the first runner is done as b is pushed':
          meanwhile = () => done(reading[0]);
          await push('b');
          await others();
          break;
        case 'the leases run out':
          time += TEN_MINUTES;
          lost = [...lost, ...reading];
          reading = [];
          break;
        case 'a runner that lost its lease is done': {
          const late = lost.shift();
          const before = stacks.length;

          if (late) {
            await report(late).catch((error: unknown) => {
              if (!(error instanceof PushDiffNotLeasedError)) {
                throw error;
              }
            });
          }
          changedByLate ||= stacks.length !== before;
        }
      }

      while (recorded.length > 0) {
        await pushes.supersedeEarlier(recorded.shift() ?? PushDiffId.of(''));
      }
      time += 1;
    };

    for (const each of steps) {
      await step(each);
    }
    for (let left = 20; left > 0 && (reading.length > 0 || take()); left -= 1) {
      await done(reading[0]);
      await step(null);
    }

    const latest = stacks[stacks.length - 1].origin;

    observe(
      'shown',
      latest.kind === 'push' ? latest.head.value.slice(0, 1) : 'the run',
    );
    observe(
      'still waiting',
      [...diffs.values()].filter((each) => each.status === 'waiting').length,
    );
    observe('changed by a late runner', changedByLate);
    observe('read more than was pushed', read > pushed);
    observe('took an older push', tookOlder);
  }),
  check: ({ steps }, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'still waiting',
      'nothing waits at last',
      seen(observations, 'still waiting'),
      0,
    ) ??
    differs(
      'shown',
      'the last push shows',
      seen(observations, 'shown'),
      expected.shown,
    ) ??
    differs(
      'changed by a late runner',
      'a late runner changes nothing',
      seen(observations, 'changed by a late runner'),
      false,
    ) ??
    differs(
      'read more than was pushed',
      'no push is read twice',
      seen(observations, 'read more than was pushed'),
      false,
    ) ??
    (steps.some(
      (step) =>
        step === 'the leases run out' ||
        step.startsWith('pushed away and back'),
    )
      ? null
      : differs(
          'took an older push',
          'only the last push is taken',
          seen(observations, 'took an older push'),
          false,
        )) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'one still waits',
      law: 'nothing waits at last',
      history: { enumerated: 1 },
      corrupt: saying('still waiting', 1),
    },
    {
      name: 'nothing shows',
      law: 'the last push shows',
      history: { enumerated: 1 },
      corrupt: saying('shown', null),
    },
    {
      name: 'a late runner makes a stack',
      law: 'a late runner changes nothing',
      history: { enumerated: 1 },
      corrupt: saying('changed by a late runner', true),
    },
    {
      name: 'an older one is taken',
      law: 'only the last push is taken',
      history: { enumerated: 1 },
      corrupt: saying('took an older push', true),
    },
    {
      name: 'one is read twice',
      law: 'no push is read twice',
      history: { enumerated: 1 },
      corrupt: saying('read more than was pushed', true),
    },
  ],
});
