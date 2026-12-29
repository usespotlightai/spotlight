// The diffs of pushes and the checks of stacks that wait for a runner, in one queue for each workspace.
//
//   a claims; a claims                      // → the diff first, then the check that waits longest
//   the first is reserved for b; a claims   // → the check, as the diff is kept for b
//   a claims, and b takes the diff first    // → the check
import type { PatchWriterPort } from '@change-review/application/ports/patch-writer.port';
import { ClaimReviewWork } from '@change-review/application/services/claim-review-work.service';
import { ProvisionReviewWork } from '@change-review/application/services/provision-review-work.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { PushDiff } from '@change-review/domain/aggregates/push-diff.aggregate';
import { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import { PushDiffVersionConflictError } from '@change-review/domain/exceptions/push-diff-version-conflict.error';
import { StackCheckVersionConflictError } from '@change-review/domain/exceptions/stack-check-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { PushDiffRepository } from '@change-review/domain/repositories/push-diff.repository';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import type { Diff } from '@change-review/domain/value-objects/diff.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type {
  ClaimedReviewWork,
  ReviewWork,
} from '@runs/application/ports/review-work.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { ReviewWorkId } from '@shared-kernel/domain/value-objects/review-work-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  freeAt,
  holderAt,
  letGo,
  newWork,
  provisionFailedAt,
  renewedAt,
  reservableAt,
  reservedFor,
  type Runner,
  takenBy,
  type Work,
} from './runner-work';

const STEPS = [
  'a claims',
  'b claims',
  'a claims what is reserved for it',
  'b claims what is reserved for it',
  'the first is reserved for a',
  'the last is reserved for b',
  'a hands back what it got last',
  'a renews what it got last',
  'the reservation of a is dropped',
  'no runner a comes up',
  '5 minutes',
  '10 minutes',
] as const;

type Step = (typeof STEPS)[number];

const RIVALS = [
  'b claims',
  'the last is reserved for b',
  'a hands back what it got last',
  'a claims what is reserved for it',
] as const satisfies readonly Step[];

// The check needs a runner with a GPU, as runner a is. The check and its second round are of the stack `same_1`, and the
// diff has that id too.
const NAMES = ['diff', 'check', 'second round'] as const;

type Name = (typeof NAMES)[number];

// Seconds before the start, for the second round. The check waits for a minute, the diff for less than either.
const WAITED = { 'as long': 60, longer: 90, shorter: 45 } as const;

type Waited = keyof typeof WAITED;

interface History {
  readonly secondRoundWaited: Waited;
  readonly steps: readonly Step[];
  // What another does when the last step is about to be saved.
  readonly rival: (typeof RIVALS)[number] | null;
}

const SINCE = { diff: -30, check: -60 } as const;

type Works = Readonly<Record<Name, Work>>;

interface Queue {
  readonly works: Works;
  readonly now: number;
  readonly lastOfA: Name | null;
  readonly reservedForA: Name | null;
}

interface After {
  readonly queue: Queue;
  readonly says: string;
}

const begun = (waited: Waited): Queue => ({
  works: {
    diff: newWork(SINCE.diff),
    check: newWork(SINCE.check),
    'second round': newWork(-WAITED[waited]),
  },
  now: 0,
  lastOfA: null,
  reservedForA: null,
});

const orderOf = (waited: Waited): readonly Name[] =>
  waited === 'longer'
    ? ['diff', 'second round', 'check']
    : ['diff', 'check', 'second round'];

const fits = (name: Name, by: Runner): boolean =>
  name !== 'check' || by === 'a';

const withWork = (queue: Queue, name: Name, work: Work): Queue => ({
  ...queue,
  works: { ...queue.works, [name]: work },
});

const after = (
  queue: Queue,
  step: Step,
  order: readonly Name[],
  rival: (typeof RIVALS)[number] | null = null,
): After => {
  const { works, now } = queue;
  // As the rival left it. A step that saves nothing meets none.
  const met = rival === null ? queue : after(queue, rival, order).queue;

  const claims = (by: Runner, isReservedOnly: boolean): After => {
    const got = order.find((name) => {
      const work = works[name];

      return (
        fits(name, by) &&
        freeAt(work, now, by) &&
        (!isReservedOnly ||
          (work.reserved?.by === by && now < work.reserved.until)) &&
        // What the rival changed is passed over.
        met.works[name] === work
      );
    });

    if (got === undefined) {
      // Nothing was about to be saved, or the rival came at the first that was.
      const wouldSave =
        rival !== null && after(queue, step, order).says !== 'nothing';

      return { queue: wouldSave ? met : queue, says: 'nothing' };
    }
    const taken = withWork(met, got, takenBy(works[got], by, now));

    return {
      queue: by === 'a' ? { ...taken, lastOfA: got } : taken,
      says: got,
    };
  };
  const reserves = (name: Name | undefined, by: Runner): After => {
    if (name === undefined) {
      return { queue, says: 'nothing waits' };
    }
    const named = by === 'a' ? { ...met, reservedForA: name } : met;

    return reservableAt(met.works[name], now)
      ? {
          queue: withWork(named, name, reservedFor(met.works[name], by, now)),
          says: `${name} for 5 min`,
        }
      : { queue: named, says: `${name} not` };
  };
  const waiting = order.filter((name) => reservableAt(works[name], now));

  switch (step) {
    case 'a claims':
      return claims('a', false);
    case 'b claims':
      return claims('b', false);
    case 'a claims what is reserved for it':
      return claims('a', true);
    case 'b claims what is reserved for it':
      return claims('b', true);
    case 'the first is reserved for a':
      return reserves(itemAt(waiting, 0), 'a');
    case 'the last is reserved for b':
      return reserves(itemAt(waiting, waiting.length - 1), 'b');
    case 'a hands back what it got last':
    case 'a renews what it got last': {
      const name = queue.lastOfA;
      const renews = step === 'a renews what it got last';

      if (name === null || holderAt(works[name], now) !== 'a') {
        return { queue, says: renews ? 'stop' : 'done' };
      }
      const work = met.works[name];

      if (holderAt(work, now) !== 'a') {
        return { queue: met, says: renews ? 'stop' : 'done' };
      }

      return renews
        ? { queue: withWork(met, name, renewedAt(work, now)), says: 'renewed' }
        : {
            // An attempt handed back doesn't count.
            queue: withWork(met, name, {
              ...letGo(work),
              attempts: work.attempts - 1,
            }),
            says: 'done',
          };
    }
    case 'the reservation of a is dropped':
    case 'no runner a comes up': {
      const name = queue.reservedForA;

      if (name === null || works[name].reserved?.by !== 'a') {
        return { queue, says: 'done' };
      }
      const work = met.works[name];

      if (work.reserved?.by !== 'a') {
        return { queue: met, says: 'done' };
      }

      return {
        queue: withWork(
          met,
          name,
          step === 'no runner a comes up'
            ? (provisionFailedAt(work, now) ?? work)
            : { ...work, reserved: null },
        ),
        says: 'done',
      };
    }
    case '5 minutes':
      return { queue: { ...queue, now: now + 300 }, says: 'done' };
    case '10 minutes':
      return { queue: { ...queue, now: now + 600 }, says: 'done' };
  }
};

const queueAfter = (waited: Waited, steps: readonly Step[]): Queue =>
  steps.reduce<Queue>(
    (queue, step) => after(queue, step, orderOf(waited)).queue,
    begun(waited),
  );

const saves = (waited: Waited, steps: readonly Step[], last: Step): boolean => {
  const before = queueAfter(waited, steps);

  return after(before, last, orderOf(waited)).queue.works !== before.works;
};

const histories: readonly History[] = [
  ...sequences(STEPS, 4).map((steps) => ({
    secondRoundWaited: 'as long' as const,
    steps,
    rival: null,
  })),
  ...(['longer', 'shorter'] as const).flatMap((secondRoundWaited) =>
    sequences(STEPS, 3).map((steps) => ({
      secondRoundWaited,
      steps,
      rival: null,
    })),
  ),
  ...sequences(STEPS, 2).flatMap((steps) =>
    STEPS.filter((last) => saves('as long', steps, last)).flatMap((last) =>
      RIVALS.map((rival) => ({
        secondRoundWaited: 'as long' as const,
        steps: [...steps, last],
        rival,
      })),
    ),
  ),
];

const START = Date.parse('2026-12-01T09:00:00.000Z');
const at = (seconds: number): Date => new Date(START + seconds * 1000);
const WS = WorkspaceId.of('ws_1');
const OTHER_WS = WorkspaceId.of('ws_2');
const RUNNERS = {
  a: { id: RunnerId.of('runner_a'), offer: RunnerOffer.of(['gpu']) },
  b: { id: RunnerId.of('runner_b'), offer: RunnerOffer.none() },
} as const;
const POOL = PoolId.of('pool_burst');

const sha = (digit: string): CommitSha => {
  const parsed = CommitSha.parsed(digit.repeat(40));

  if (!parsed) {
    throw new Error(`${digit} makes no commit sha.`);
  }

  return parsed;
};

const aDiff = PushDiff.record({
  id: PushDiffId.of('same_1'),
  workspaceId: WS,
  taskId: TaskId.of('task_1'),
  pullRequest: PullRequestUrl.of('https://github.com/acme/web/pull/7'),
  push: {
    head: sha('b'),
    baseTip: sha('a'),
    pushedBy: Pusher.of('ann'),
    pushedAt: at(-600),
  },
  placement: RunnerPlacement.anywhere(),
  now: at(SINCE.diff),
});

const aCheck = (
  stack: string,
  workspaceId: WorkspaceId,
  command: string,
  since: number,
  placement = RunnerPlacement.anywhere(),
): StackCheck =>
  StackCheck.begin({
    stackId: ChangeStackId.of(stack),
    runId: RunId.of(`run_of_${stack}`),
    taskId: null,
    teamId: TeamId.of('team_1'),
    trial: true,
    workspaceId,
    request: CheckRequest.of(command, null, placement),
    stack: RepositoryStack.of({ repository: null, startedAt: at(-900) }),
    entries: [],
    now: at(since),
  });

const diffAt = (diff: PushDiff, version: number): PushDiff =>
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
    version,
  });

const checkAt = (
  check: StackCheck,
  version: number,
  id = check.id,
): StackCheck =>
  StackCheck.rehydrate({
    id,
    runId: check.runId,
    taskId: check.taskId,
    teamId: check.teamId,
    trial: check.trial,
    workspaceId: check.workspaceId,
    request: check.request,
    stack: check.stack,
    stage: check.stage,
    entries: check.entries,
    redraftCount: check.redraftCount,
    waitingSince: check.waitingSince,
    version,
  });

const nameOf = (work: ReviewWork): string =>
  work.id.value !== 'same_1'
    ? 'of another workspace'
    : work.kind === 'diff'
      ? 'diff'
      : work.recheck
        ? 'second round'
        : 'check';

const workOf = (claimed: ClaimedReviewWork): ReviewWork =>
  claimed.kind === 'diff'
    ? { kind: 'diff', id: claimed.diffId }
    : { kind: 'check', id: claimed.checkId, recheck: claimed.recheck };

// What the runner needs is that of the work it got.
const COMMANDS: Readonly<Record<string, string>> = {
  check: 'npm test',
  'second round': 'npm run again',
};

const aQueue = (waited: Waited) => {
  let now = 0;
  let beforeSaving: (() => Promise<unknown>) | null = null;
  let lastOfA: ReviewWork | null = null;
  let reservedForA: ReviewWork | null = null;
  let diff = aDiff;
  // Not in the order of the queue.
  const checks = [
    checkAt(
      aCheck('same_1', WS, 'npm run again', -WAITED[waited]),
      1,
      StackCheckId.recheckOf(ChangeStackId.of('same_1')),
    ),
    aCheck('same_1', WS, 'npm test', SINCE.check, RunnerPlacement.of(['gpu'])),
    aCheck('other_1', OTHER_WS, 'npm run theirs', -700),
  ];
  const rivalComes = async (): Promise<void> => {
    const rival = beforeSaving;

    beforeSaving = null;
    await rival?.();
  };
  const isOpen = (each: PushDiff | StackCheck): boolean =>
    each.status === 'waiting' &&
    each.reservation === null &&
    (each.provisioning.nextAttemptAt?.getTime() ?? 0) <= at(now).getTime();
  const expiredOf = <Id,>(
    id: Id,
    { reservation }: Pick<PushDiff, 'reservation'>,
    time: Date,
  ) =>
    reservation && reservation.until <= time
      ? [{ id, runner: reservation.runner, until: reservation.until }]
      : [];
  const isFor = (each: PushDiff | StackCheck, runner: RunnerId): boolean =>
    each.reservation?.runner.equals(runner) === true;

  const diffRepository = partial<PushDiffRepository>({
    find: async ({ value }) => (value === 'same_1' ? diff : null),
    save: async (changed) => {
      await rivalComes();

      if (changed.version !== diff.version) {
        throw new PushDiffVersionConflictError(changed.id);
      }
      diff = diffAt(changed, changed.version + 1);
    },
    waitingIn: async (workspace) => (workspace.equals(WS) ? [diff] : []),
    workspacesWaiting: async () => (isOpen(diff) ? [WS] : []),
    withExpiredReservations: async (time) => expiredOf(diff.id, diff, time),
    reservedFor: async (runner) => (isFor(diff, runner) ? [diff] : []),
  });
  const checkRepository = partial<StackCheckRepository>({
    find: async (id) => checks.find((each) => each.id.equals(id)) ?? null,
    ofStack: async (stack) =>
      checks.filter((each) => each.stackId.equals(stack)),
    save: async (changed) => {
      await rivalComes();

      const index = checks.findIndex((each) => each.id.equals(changed.id));

      if (checks[index]?.version !== changed.version) {
        throw new StackCheckVersionConflictError(changed.id);
      }
      checks[index] = checkAt(changed, changed.version + 1);
    },
    waitingIn: async (workspace) =>
      checks.filter((each) => each.workspaceId.equals(workspace)),
    workspacesWaiting: async () => {
      const open = checks.filter(isOpen);

      return [WS, OTHER_WS].filter((workspace) =>
        open.some((each) => each.workspaceId.equals(workspace)),
      );
    },
    withExpiredReservations: async (time) =>
      checks.flatMap((each) => expiredOf(each.id, each, time)),
    reservedFor: async (runner) => checks.filter((each) => isFor(each, runner)),
  });
  const claiming = new ClaimReviewWork(
    checkRepository,
    partial<ChangeStackRepository>({
      find: async (id) =>
        partial<ChangeStack>({
          id,
          repository: null,
          base: null,
          diff: partial<Diff>({}),
          checkSteps: () => [],
        }),
    }),
    partial<PatchWriterPort>({ filesOf: () => [] }),
    { inTransaction: (work) => work() },
    diffRepository,
  );
  const provisioning = new ProvisionReviewWork(checkRepository, diffRepository);

  const awaiting = async (
    workspace: WorkspaceId,
    max: number,
  ): Promise<readonly ReviewWork[]> => {
    const all: ReviewWork[] = [];

    for (let after: string | null = null; all.length < 9;) {
      const page = await provisioning.awaiting(workspace, at(now), {
        after,
        max,
      });

      if (page.next === null) {
        return all;
      }
      all.push(...page.waiting.map(({ work }) => work));
      after = page.next;
    }

    throw new Error('the pages never end');
  };
  const claimedBy = async (
    by: Runner,
    isReserved: boolean,
  ): Promise<string> => {
    const { id, offer } = RUNNERS[by];
    const claimed = isReserved
      ? await claiming.claimReserved(id, offer, at(now))
      : await claiming.claimNext(WS, id, offer, at(now));

    if (!claimed) {
      return 'nothing';
    }
    const work = workOf(claimed);
    const name = nameOf(work);

    if (by === 'a') {
      lastOfA = work;
    }
    if (claimed.kind === 'check' && claimed.command !== COMMANDS[name]) {
      return `${name}, with the command of another`;
    }

    return name;
  };
  const reserved = async (
    by: Runner,
    pick: (all: readonly ReviewWork[]) => ReviewWork | undefined,
  ): Promise<string> => {
    const work = pick(await awaiting(WS, 2));

    if (!work) {
      return 'nothing waits';
    }
    if (by === 'a') {
      reservedForA = work;
    }
    const until = await provisioning.reserve(
      work,
      RUNNERS[by].id,
      POOL,
      at(now),
    );

    return until
      ? `${nameOf(work)} for ${(until.getTime() - at(now).getTime()) / 60_000} min`
      : `${nameOf(work)} not`;
  };

  const doing = async (step: Step): Promise<string> => {
    const { id } = RUNNERS.a;

    switch (step) {
      case 'a claims':
        return claimedBy('a', false);
      case 'b claims':
        return claimedBy('b', false);
      case 'a claims what is reserved for it':
        return claimedBy('a', true);
      case 'b claims what is reserved for it':
        return claimedBy('b', true);
      case 'the first is reserved for a':
        return reserved('a', (all) => itemAt(all, 0));
      case 'the last is reserved for b':
        return reserved('b', (all) => itemAt(all, all.length - 1));
      case 'a hands back what it got last':
        if (lastOfA) {
          await claiming.unclaim(lastOfA, id, at(now));
        }
        return 'done';
      case 'a renews what it got last':
        return lastOfA ? claiming.renewLease(lastOfA, id, at(now)) : 'stop';
      case 'the reservation of a is dropped':
        if (reservedForA) {
          await provisioning.unreserve(reservedForA, id);
        }
        return 'done';
      case 'no runner a comes up':
        if (reservedForA) {
          await provisioning.failed(
            reservedForA,
            id,
            ProvisionFailure.of('http-error', 'answered 503'),
            at(now),
          );
        }
        return 'done';
      case '5 minutes':
        now += 300;
        return 'done';
      case '10 minutes':
        now += 600;
        return 'done';
    }
  };

  return {
    doing,
    beforeSaving: (rival: () => Promise<unknown>): void => {
      beforeSaving = rival;
    },
    seen: async () => {
      const leased = async (kind: 'diff' | 'check', by: Runner) =>
        (await claiming.isLeasedBy(
          { kind, id: ReviewWorkId.of('same_1') },
          RUNNERS[by].id,
          at(now),
        ))
          ? [`${kind} by ${by}`]
          : [];

      return {
        asksForRunners: (await awaiting(WS, 1)).map(nameOf),
        others: (await awaiting(OTHER_WS, 1)).map(nameOf),
        placements: (await claiming.waitingPlacements(WS, at(now)))
          .map((each) =>
            each.equals(RunnerPlacement.of(['gpu'])) ? 'gpu' : 'any',
          )
          .sort(),
        expired: (await provisioning.expired(at(now)))
          .map(({ work, runner }) => `${nameOf(work)} for ${runner.value}`)
          .sort(),
        leased: [
          ...(await leased('diff', 'a')),
          ...(await leased('diff', 'b')),
          ...(await leased('check', 'a')),
          ...(await leased('check', 'b')),
        ],
        workspaces: (await provisioning.workspacesAwaiting(at(now)))
          .map(({ value }) => value)
          .sort(),
      };
    },
  };
};

const shown = ({ works, now }: Queue, order: readonly Name[]) => {
  const leased = (names: readonly Name[], by: Runner): boolean =>
    names.some((name) => holderAt(works[name], now) === by);
  const ofStack = ['check', 'second round'] as const;

  return {
    asksForRunners: order.filter((name) => reservableAt(works[name], now)),
    others: ['of another workspace'],
    placements: NAMES.filter((name) => freeAt(works[name], now, null))
      .map((name) => (name === 'check' ? 'gpu' : 'any'))
      .sort(),
    expired: NAMES.flatMap((name) => {
      const { reserved } = works[name];

      return reserved && reserved.until <= now
        ? [`${name} for runner_${reserved.by}`]
        : [];
    }).sort(),
    leased: [
      ...(leased(['diff'], 'a') ? ['diff by a'] : []),
      ...(leased(['diff'], 'b') ? ['diff by b'] : []),
      ...(leased(ofStack, 'a') ? ['check by a'] : []),
      ...(leased(ofStack, 'b') ? ['check by b'] : []),
    ],
    workspaces: NAMES.some(
      (name) =>
        works[name].reserved === null && works[name].provisionFrom <= now,
    )
      ? ['ws_1', 'ws_2']
      : ['ws_2'],
  };
};

oracleProperty({
  id: 'change-review-work-queue',
  law: {
    statement:
      'A runner that asks gets the first piece of review work of its workspace that it may take: diffs of pushes first, then checks, the longest waiting first. It gets none that needs another runner, that another holds, or that is kept for another. One that somebody took meanwhile is passed over for the next. A runner started for a piece gets only what is kept for it. Spotlight asks for a runner once for each piece, in the same order, however many it reads at a time. A runner hands back and renews only what it holds, and that alone: a diff, a check and its second round never stand for each other.',
    authority:
      "review-work-order.ts: 'push diffs first, by the time Spotlight recorded them, then checks, by how long they wait.' provision-review-work.service.ts: 'an item that leaves the queue moves no other item back past the cursor.' claim-review-work.service.spec.ts: 'claims the next waiting check when another runner took the first one meanwhile' and 'claims no check reserved for another runner'. provision-review-work.service.spec.ts: 'reserves the round of the check the work names, and no other'.",
    limits:
      'One diff and two checks in one workspace, and one check in another. A check and its second round do not wait at once in Spotlight; here they do, so that a mistake between them shows. One other comes in between at most, so the giving up after three conflicts is not here. When a lease, a reservation and a wait end is in change-review-stack-checks and change-review-push-diffs, and what the database does with claims at once in review-work-races.e2e-spec.',
  },
  owns: [
    'src/contexts/change-review/application/services/claim-review-work.service.ts#ClaimReviewWork',
    'src/contexts/change-review/application/services/provision-review-work.service.ts#ProvisionReviewWork',
    'src/contexts/change-review/domain/services/review-work-order.ts#reviewWorkOrder',
  ],
  histories,
  label: ({ secondRoundWaited, steps, rival }) =>
    `second round waited ${secondRoundWaited}: ${steps.join('; ')}${rival === null ? '' : `, and meanwhile ${rival}`}`,
  model: ({ secondRoundWaited, steps, rival }) => {
    const order = orderOf(secondRoundWaited);
    const { queue, says } = after(
      queueAfter(secondRoundWaited, steps.slice(0, -1)),
      steps[steps.length - 1] ?? '5 minutes',
      order,
      rival,
    );

    return { says, ...shown(queue, order) };
  },
  driver: noting(
    async ({ secondRoundWaited, steps, rival }: History, observe) => {
      const queue = aQueue(secondRoundWaited);
      let says = 'done';

      for (const [index, step] of steps.entries()) {
        if (rival !== null && index === steps.length - 1) {
          queue.beforeSaving(async () => queue.doing(rival));
        }
        says = await queue.doing(step);
      }

      observe('outcome', { says, ...(await queue.seen()) });
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'the first piece that the runner may take',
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
      law: 'the first piece that the runner may take',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
