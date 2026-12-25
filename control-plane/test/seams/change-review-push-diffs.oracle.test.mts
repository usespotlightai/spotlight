// The diff of a push, as runners take it, report on it, or never come.
//
//   a claims; 10 minutes; b claims  // → b makes it, on the second attempt
//   a claims; a newer push          // → a goes on: nothing changes
import { PushDiff } from '@change-review/domain/aggregates/push-diff.aggregate';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { RunnerAssignment } from '@change-review/domain/value-objects/runner-assignment.vo';
import { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  freeAt,
  holderAt,
  isWait,
  letGo,
  newWork,
  provisionFailedAt,
  renewedAt,
  reservableAt,
  reservedFor,
  type Start,
  STARTS,
  takenBy,
  usedUp,
  waitedOutAt,
  WAITS,
} from './runner-work';

const STEPS = [
  '5 seconds',
  '4 minutes 55',
  '5 minutes',
  'an hour',
  'reserved for a',
  'reserved for b',
  'a claims',
  'b claims',
  'a renews',
  'a hands back',
  'reservation of a dropped',
  'a fails',
  'a made it',
  'a was late',
  'a was refused',
  'no runner a',
  'never a runner a',
  'the wait ends',
  'a newer push',
  'deleted',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly start: Start;
  readonly steps: readonly Step[];
}

const SETTLED = {
  'a made it': 'diffed',
  'a was late': 'superseded',
  'a was refused': 'failed',
} as const;

const settles = (step: Step): step is keyof typeof SETTLED => step in SETTLED;

const START = Date.parse('2026-11-20T09:00:00.000Z');
const at = (seconds: number): Date => new Date(START + seconds * 1000);
const A = RunnerId.of('runner_a');
const B = RunnerId.of('runner_b');
const POOL = PoolId.of('pool_burst');

const sha = (digit: string): CommitSha => {
  const parsed = CommitSha.parsed(digit.repeat(40));

  if (!parsed) {
    throw new Error(`${digit} makes no commit sha.`);
  }

  return parsed;
};

const applied = (diff: PushDiff, step: Step, now: Date): PushDiff => {
  switch (step) {
    case 'reserved for a':
      return diff.reservedFor(A, POOL, now);
    case 'reserved for b':
      return diff.reservedFor(B, POOL, now);
    case 'a claims':
      return diff.claimedFor(A, RunnerOffer.none(), now);
    case 'b claims':
      return diff.claimedFor(B, RunnerOffer.none(), now);
    case 'a renews':
      return diff.renewedFor(A, now);
    case 'a hands back':
      return diff.unclaimedBy(A, now);
    case 'reservation of a dropped':
      return diff.unreservedFor(A);
    case 'a fails':
      return diff.failedFor(A, 'the stacks changed', now);
    case 'a made it':
      return diff.settledBy(A, 'stacked', now);
    case 'a was late':
      return diff.settledBy(A, 'superseded', now);
    case 'a was refused':
      return diff.settledBy(A, { refused: 'the base moved' }, now);
    case 'no runner a':
      return diff.provisionFailed(
        A,
        ProvisionFailure.of('http-error', 'answered 503'),
        now,
      );
    case 'never a runner a':
      return diff.provisionFailed(
        A,
        ProvisionFailure.of('not-allowed', 'the pool refused'),
        now,
      );
    case 'the wait ends':
      return diff.expireWait(now);
    case 'a newer push':
      return diff.supersededAt(now);
    case 'deleted':
      return diff.delete();
    case '5 seconds':
    case '4 minutes 55':
    case '5 minutes':
    case 'an hour':
      return diff;
  }
};

const REFUSALS = ['PushDiffStateConflictError', 'PushDiffNotLeasedError'];

const viewed = (diff: PushDiff, now: Date) => ({
  status: diff.status,
  saysWhy: Boolean(diff.failure),
  holder: diff.beingDiffedBy(A, now)
    ? 'a'
    : diff.beingDiffedBy(B, now)
      ? 'b'
      : null,
  attempts: diff.claim.attempts,
  reserved: diff.reservation?.runner.value ?? null,
  free: [diff.claimableAt(now, A), diff.claimableAt(now, B)],
  reservable: diff.provisionableAt(now),
  overdue: diff.waitExpiredAt(now),
});

const readBack = (diff: PushDiff): PushDiff => {
  const { stage, claim } = diff;
  const provisioning = Provisioning.rehydrate(
    diff.provisioning.attempts,
    diff.provisioning.nextAttemptAt,
  );

  return PushDiff.rehydrate({
    id: diff.id,
    workspaceId: diff.workspaceId,
    taskId: diff.taskId,
    pullRequest: diff.pullRequest,
    repository: diff.repository,
    push: diff.push,
    placement: diff.placement,
    stage:
      stage.kind === 'waiting'
        ? {
            ...stage,
            assignment: RunnerAssignment.of({
              claim: RunnerClaim.rehydrate({
                claimedBy: claim.claimedBy,
                attempts: claim.attempts,
                leaseExpiresAt: claim.leaseExpiresAt,
                claimedAt: claim.claimedAt,
              }),
              reservation: diff.reservation,
              provisioning,
            }),
          }
        : { ...stage, history: { attempts: claim.attempts, provisioning } },
    recordedAt: diff.recordedAt,
    version: diff.version,
  });
};

type Status = 'waiting' | 'diffed' | 'superseded' | 'failed';

// Typed as any of them: it changes while the steps are followed.
const asStatus = (status: Status): Status => status;

const owed = ({ start, steps }: History) => {
  let status = asStatus('waiting');
  let work = newWork(0);
  let now = 0;
  let told: string[] = [];
  let taken = true;

  const drop = () => {
    if (work.reserved) {
      told.push(`reservation dropped ${work.reserved.by}`);
      work = { ...work, reserved: null };
    }
  };
  // Whoever had it last is let go, also when that lease ran out before.
  const letHolderGo = () => {
    if (work.held) {
      told.push(`let go ${work.held.by}`);
    }
  };
  const end = (as: 'diffed' | 'superseded' | 'failed') => {
    letHolderGo();
    drop();
    status = as;
    work = letGo(work);
  };

  for (const step of [...STARTS[start], ...steps]) {
    told = [];
    taken = true;

    if (isWait(step)) {
      now += WAITS[step];
      continue;
    }

    const waiting = status === 'waiting';
    const byA = waiting && holderAt(work, now) === 'a';
    const held = waiting && holderAt(work, now) !== null;

    if (step === 'a claims' || step === 'b claims') {
      const by = step === 'a claims' ? 'a' : 'b';
      taken = waiting && freeAt(work, now, by);

      if (taken) {
        if (work.reserved?.by !== by) {
          drop();
        }
        if (work.held?.by !== by) {
          letHolderGo();
        }
        work = takenBy(work, by, now);
      }
    } else if (step === 'reserved for a' || step === 'reserved for b') {
      taken = waiting && reservableAt(work, now);
      work = taken
        ? reservedFor(work, step === 'reserved for a' ? 'a' : 'b', now)
        : work;
    } else if (step === 'a renews') {
      taken = byA;
      work = taken ? renewedAt(work, now) : work;
    } else if (step === 'a hands back') {
      taken = byA;

      if (taken) {
        // An attempt handed back doesn't count.
        work = { ...letGo(work), attempts: work.attempts - 1 };
        told.push('unclaimed');
      }
    } else if (step === 'a fails') {
      taken = byA || !waiting;

      if (byA) {
        if (usedUp(work)) {
          end('failed');
        } else {
          letHolderGo();
          work = letGo(work);
          told.push('queued again');
        }
      }
    } else if (settles(step)) {
      taken = byA || !waiting;

      if (byA) {
        end(SETTLED[step]);
      }
    } else if (step === 'reservation of a dropped') {
      if (work.reserved?.by === 'a') {
        drop();
      }
    } else if (step === 'no runner a' || step === 'never a runner a') {
      if (work.reserved?.by === 'a') {
        const next =
          step === 'no runner a' ? provisionFailedAt(work, now) : null;

        if (next) {
          drop();
          work = next;
        } else {
          end('failed');
        }
      }
    } else if (step === 'the wait ends') {
      taken = waiting && !held && (usedUp(work) || waitedOutAt(work, now));

      if (taken) {
        end('failed');
      }
    } else if (step === 'a newer push') {
      if (waiting && !held) {
        end('superseded');
      }
    } else if (waiting) {
      letHolderGo();
      drop();
      work = letGo(work);
    }
  }

  const waiting = status === 'waiting';

  return {
    taken,
    told,
    view: {
      status,
      saysWhy: status === 'failed',
      holder: waiting ? holderAt(work, now) : null,
      attempts: work.attempts,
      reserved: work.reserved ? `runner_${work.reserved.by}` : null,
      free: [
        waiting && freeAt(work, now, 'a'),
        waiting && freeAt(work, now, 'b'),
      ],
      reservable: waiting && reservableAt(work, now),
      overdue:
        waiting &&
        holderAt(work, now) === null &&
        (usedUp(work) || waitedOutAt(work, now)),
    },
  };
};

const TOLD: Readonly<Record<string, string>> = {
  PushDiffLeaseReleased: 'let go',
  PushDiffRequeued: 'queued again',
  PushDiffUnclaimed: 'unclaimed',
  PushDiffReservationDropped: 'reservation dropped',
};

const toldAs = (event: DomainEvent): string =>
  TOLD[event.constructor.name] ?? event.constructor.name;

oracleProperty({
  id: 'change-review-push-diffs',
  law: {
    statement:
      'One runner at a time makes the diff of a push: for 10 minutes at a time and 65 in all, at most 3 times, and first the runner it is reserved for, for 5 minutes. It fails once no attempt is left, no runner can be had, or it has waited for more than an hour and no lease runs, and then says why. A reservation still there when it ends is dropped, also after the hour. What a runner has settled stays, a newer push replaces only what no runner is making, and it tells which runner it lets go: the one that is done, or the one whose lease ran out once the work goes to another runner or ends.',
    authority:
      "push-diff.aggregate.spec.ts and runner-claim.vo.ts: LEASE_MS is 10 minutes, MAX_LEASE_MS 65 and MAX_ATTEMPTS 3; runner-reservation.vo.ts: CLAIM_WITHIN_MS is 5 minutes; runner-assignment.vo.ts: WAITING_LIMIT_MS is an hour; provision-failure.vo.ts: 5 tries, from 5 seconds apart. push-diff.aggregate.spec.ts: 'fails with the reason trimmed and cut short once no attempt is left', 'fails, and lets go of the runner whose lease expired', 'lets go of the runner whose lease expired once another claims it' and 'drops a reservation that is still there past the hour'. The unit test it replaces: 'a push diff under any order of runner, provisioner, sweeper and newer pushes'.",
    limits:
      'Three steps while it waits or is claimed and two from every other start, with two runners that fit. Which runners fit, and the wording of a failure, are in push-diff.aggregate.spec.ts; two writers at once in the database tests. A runner that takes the work again after its own lease ran out is not let go; a real runner takes work only once.',
  },
  owns: [
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.claimedFor',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.renewedFor',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.unclaimedBy',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.settledBy',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.failedFor',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.supersededAt',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.expireWait',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.delete',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.reservedFor',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.unreservedFor',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.provisionFailed',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.claimableAt',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.beingDiffedBy',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.provisionableAt',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.waitExpiredAt',
    'src/contexts/change-review/domain/aggregates/push-diff.aggregate.ts#PushDiff.rehydrate',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.claimableAt',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.provisionableAt',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.takesProvisionFailureFrom',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.claimedBy',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.reservedFor',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.withoutReservation',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.provisionFailedAt',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.renewed',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.unclaimed',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.released',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#waitExpiredSince',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#RunnerClaim.isLeasedAt',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#isLeaseActiveAt',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#RunnerClaim.isLeasedBy',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#RunnerClaim.exhausted',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#RunnerClaim.claimed',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#RunnerClaim.renewed',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#RunnerClaim.unclaimed',
    'src/contexts/change-review/domain/value-objects/runner-claim.vo.ts#RunnerClaim.released',
  ],
  histories: (
    [
      'waiting',
      'claimed',
      'reserved',
      'reserved for more than an hour',
      'on its last attempt',
      'held for an hour',
      'waiting for its fifth runner',
    ] as const
  ).flatMap((start) =>
    sequences(STEPS, start === 'waiting' || start === 'claimed' ? 3 : 2).map(
      (steps) => ({ start, steps }),
    ),
  ),
  label: ({ start, steps }) => [start, ...steps].join('; '),
  resolve: (history: History) => history,
  model: owed,
  driver: noting(({ start, steps }, observe) => {
    let now = 0;
    let taken = true;
    let diff = PushDiff.record({
      id: PushDiffId.of('diff_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      taskId: TaskId.of('task_1'),
      pullRequest: PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
      push: {
        head: sha('b'),
        baseTip: sha('a'),
        pushedBy: Pusher.of('octocat'),
        pushedAt: at(0),
      },
      placement: RunnerPlacement.anywhere(),
      now: at(0),
    });

    for (const step of [...STARTS[start], ...steps]) {
      diff.pullEvents();
      taken = true;
      now += isWait(step) ? WAITS[step] : 0;

      try {
        diff = applied(diff, step, at(now));
      } catch (error) {
        if (!(error instanceof Error && REFUSALS.includes(error.name))) {
          throw error;
        }
        taken = false;
      }
    }

    observe('taken', taken);
    observe(
      'told',
      steps.length + STARTS[start].length === 0
        ? []
        : diff
            .pullEvents()
            .map((event) =>
              'runner' in event && event.runner instanceof RunnerId
                ? `${toldAs(event)} ${event.runner.value.slice(-1)}`
                : toldAs(event),
            )
            .sort(),
    );
    observe('diff', viewed(diff, at(now)));
    observe('read back', viewed(readBack(diff), at(now)));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'taken',
      'only what may happen does',
      seen(observations, 'taken'),
      expected.taken,
    ) ??
    differs(
      'diff',
      'one runner at a time',
      seen(observations, 'diff'),
      expected.view,
    ) ??
    differs(
      'read back',
      'read back as it was saved',
      seen(observations, 'read back'),
      expected.view,
    ) ??
    differs(
      'told',
      'who is let go is told',
      seen(observations, 'told'),
      [...expected.told].sort(),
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
      name: 'a step is refused',
      law: 'only what may happen does',
      history: { enumerated: 0 },
      corrupt: saying('taken', false),
    },
    {
      name: 'its state is another',
      law: 'one runner at a time',
      history: { enumerated: 0 },
      corrupt: saying('diff', null),
    },
    {
      name: 'it is read back as another',
      law: 'read back as it was saved',
      history: { enumerated: 0 },
      corrupt: saying('read back', null),
    },
    {
      name: 'a runner is told something else',
      law: 'who is let go is told',
      history: { enumerated: 0 },
      corrupt: saying('told', ['let go']),
    },
  ],
});
