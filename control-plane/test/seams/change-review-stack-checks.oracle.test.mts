// The check of a change stack, as runners take it, report on it, or never come.
//
//   a claims; a layer fails  // → the agent redraws the layers, once
//   a claims; 10 minutes     // → any runner may take it, on the second attempt
import {
  type PlannedCheck,
  StackCheck,
} from '@change-review/domain/aggregates/stack-check.aggregate';
import { StackChecked } from '@change-review/domain/events/stack-checked.event';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import { RunnerAssignment } from '@change-review/domain/value-objects/runner-assignment.vo';
import { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import {
  type CheckedStep,
  skipOf,
  type StepId,
  WHOLE_STEP,
} from '@change-review/domain/value-objects/stack-check.vo';
import { LayerId } from '@change-review/domain/value-objects/stack-ids';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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
  type Runner,
  type Start,
  STARTS,
  takenBy,
  waitedOutAt,
  WAITS,
} from './runner-work';

const STEPS = [
  '5 seconds',
  '5 minutes',
  'an hour',
  'reserved for a',
  'reserved for b',
  'a claims',
  'b claims',
  'a renews',
  'a hands back',
  'reservation of a dropped',
  'a skips',
  'passes',
  'a layer fails',
  'the whole fails',
  'no runner a',
  'never a runner a',
  'the wait ends',
  'redrafted',
  'layers kept',
  'checked again',
  'deleted',
] as const;

type Step = (typeof STEPS)[number];

// How its first check went, before the steps.
const CHECKED = {
  redrafting: ['a claims', 'a layer fails'],
  'redrafted once': ['a claims', 'a layer fails', 'redrafted'],
  'redrafted after more than an hour': [
    'a claims',
    'a layer fails',
    'an hour',
    '5 seconds',
    'redrafted',
  ],
  passed: ['a claims', 'passes'],
  'checked again': ['a claims', 'passes', 'checked again', 'a claims'],
} as const satisfies Record<string, readonly Step[]>;

interface History {
  readonly start: Start | keyof typeof CHECKED;
  readonly trial: boolean;
  readonly steps: readonly Step[];
}

const ALL_STARTS = { ...STARTS, ...CHECKED };

const START = Date.parse('2026-11-20T09:00:00.000Z');
const at = (seconds: number): Date => new Date(START + seconds * 1000);
const A = RunnerId.of('runner_a');
const B = RunnerId.of('runner_b');
const POOL = PoolId.of('pool_burst');
const FIRST = LayerId.of('c1.l1');
const SECOND = LayerId.of('c1.l2');

const STEP_IDS: readonly StepId[] = [WHOLE_STEP, FIRST, SECOND];

const PLANNED: PlannedCheck = {
  steps: STEP_IDS.map((id) => ({
    id,
    startsOver: true,
    hunks: [],
    stopsOnFailure: false,
    runsSetup: false,
  })),
  layers: [FIRST, SECOND],
  leftOut: [],
};

const went = (step: StepId, passed: boolean): CheckedStep => ({
  step,
  passed,
  output: '',
  durationMs: 1_000,
});

const applied = (check: StackCheck, step: Step, now: Date): StackCheck => {
  const found = (whole: boolean, layer: boolean) =>
    check.recordResult(
      A,
      PLANNED,
      whole
        ? [went(WHOLE_STEP, true), went(FIRST, layer), went(SECOND, true)]
        : [went(WHOLE_STEP, false)],
      now,
    );

  switch (step) {
    case 'reserved for a':
      return check.reservedFor(A, POOL, now);
    case 'reserved for b':
      return check.reservedFor(B, POOL, now);
    case 'a claims':
      return check.claimedFor(A, RunnerOffer.none(), now);
    case 'b claims':
      return check.claimedFor(B, RunnerOffer.none(), now);
    case 'a renews':
      return check.renewedFor(A, now);
    case 'a hands back':
      return check.unclaimedBy(A, now);
    case 'reservation of a dropped':
      return check.unreservedFor(A);
    case 'a skips':
      return check.skip(A, skipOf('checkout-failed', 'git said no'), now);
    case 'passes':
      return found(true, true);
    case 'a layer fails':
      return found(true, false);
    case 'the whole fails':
      return found(false, false);
    case 'no runner a':
      return check.provisionFailed(
        A,
        ProvisionFailure.of('http-error', 'answered 503'),
        now,
      );
    case 'never a runner a':
      return check.provisionFailed(
        A,
        ProvisionFailure.of('not-allowed', 'the pool refused'),
        now,
      );
    case 'the wait ends':
      return check.expireWait(now);
    case 'redrafted':
      return check.redrafted(check.entries, now);
    case 'layers kept':
      return check.retainCheckedLayers(now);
    case 'checked again':
      return check.rechecking(now);
    case 'deleted':
      return check.delete();
    case '5 seconds':
    case '5 minutes':
    case 'an hour':
      return check;
  }
};

const REFUSALS = ['InvalidStackCheckError', 'StackCheckNotLeasedError'];

const viewed = (check: StackCheck, now: Date) => ({
  status: check.status,
  shows: check.statusAt(now),
  ended: check.outcome && {
    as: check.outcome.status,
    skippedFor: check.outcome.skip === null ? null : check.outcome.skip.code,
    at: (check.outcome.checkedAt.getTime() - START) / 1000,
    foundOfWhole: check.outcome.whole !== null,
    foundOfLayers: check.outcome.layers.length,
  },
  whole: check.outcome?.whole?.passed ?? null,
  failedLayers: check.failedLayers().length,
  second: check.recheck,
  mayRecheck: check.recheckable,
  redrafts: check.redraftCount,
  holder: check.beingCheckedBy(A, now)
    ? 'a'
    : check.beingCheckedBy(B, now)
      ? 'b'
      : null,
  attempts: check.claim.attempts,
  reserved: check.reservation?.runner.value ?? null,
  free: [check.claimableAt(now, A), check.claimableAt(now, B)],
  reservable: check.provisionableAt(now),
  overdue: check.waitExpiredAt(now),
});

const readBack = (check: StackCheck): StackCheck => {
  const { stage, claim } = check;
  const provisioning = Provisioning.rehydrate(
    check.provisioning.attempts,
    check.provisioning.nextAttemptAt,
  );

  return StackCheck.rehydrate({
    id: check.id,
    runId: check.runId,
    taskId: check.taskId,
    teamId: check.teamId,
    trial: check.trial,
    workspaceId: check.workspaceId,
    request: check.request,
    stack: check.stack,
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
              reservation: check.reservation,
              provisioning,
            }),
          }
        : { ...stage, history: { attempts: claim.attempts, provisioning } },
    entries: check.entries,
    redraftCount: check.redraftCount,
    waitingSince: check.waitingSince,
    version: check.version,
  });
};

const owed = ({ start, trial, steps }: History) => {
  let status: 'waiting' | 'redrafting' | 'checked' | 'skipped' = 'waiting';
  let ended: {
    as: 'checked' | 'skipped';
    skippedFor: string | null;
    at: number;
    foundOfWhole: boolean;
    foundOfLayers: number;
  } | null = null;
  let whole: boolean | null = null;
  let failedLayers = 0;
  let second = false;
  let redrafts = 0;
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
  // Names whoever had it last, also when that lease ran out before.
  const skip = (skippedFor: string) => {
    const by: Runner | null = work.held?.by ?? null;
    drop();
    status = 'skipped';
    ended = {
      as: 'skipped',
      skippedFor,
      at: now,
      foundOfWhole: false,
      foundOfLayers: 0,
    };
    work = letGo(work);
    told.push(by ? `ended null ${by}` : 'ended null');
  };

  for (const step of [...ALL_STARTS[start], ...steps]) {
    told = [];
    taken = true;

    if (isWait(step)) {
      now += WAITS[step];
      continue;
    }

    const waiting = status === 'waiting';
    const byA = waiting && holderAt(work, now) === 'a';

    switch (step) {
      case 'a claims':
      case 'b claims': {
        const by = step === 'a claims' ? 'a' : 'b';
        taken = waiting && freeAt(work, now, by);

        if (taken) {
          if (work.reserved?.by !== by) {
            drop();
          }
          if (work.held && work.held.by !== by) {
            told.push(`lapsed ${work.held.by}`);
          }
          work = takenBy(work, by, now);
        }
        break;
      }
      case 'reserved for a':
      case 'reserved for b':
        taken = waiting && reservableAt(work, now);
        work = taken
          ? reservedFor(work, step === 'reserved for a' ? 'a' : 'b', now)
          : work;
        break;
      case 'a renews':
        taken = byA;
        work = taken ? renewedAt(work, now) : work;
        break;
      case 'a hands back':
        taken = byA;

        if (taken) {
          work = { ...letGo(work), attempts: work.attempts - 1 };
          told.push('unclaimed');
        }
        break;
      case 'a skips':
        taken = byA;

        if (taken) {
          skip('checkout-failed');
        }
        break;
      case 'passes':
      case 'a layer fails':
      case 'the whole fails':
        taken = byA;

        if (taken) {
          whole = step !== 'the whole fails';
          ended = {
            as: 'checked',
            skippedFor: null,
            at: now,
            foundOfWhole: true,
            foundOfLayers: whole ? 2 : 0,
          };
          failedLayers = step === 'a layer fails' ? 1 : 0;
          work = letGo(work);

          // The agent redraws the layers once. A trial shows what the agent did by itself.
          if (failedLayers > 0 && !trial && redrafts === 0) {
            status = 'redrafting';
            told.push('layers failed a');
          } else {
            status = 'checked';
            told.push(`ended ${whole} a`);
          }
        }
        break;
      case 'reservation of a dropped':
        if (work.reserved?.by === 'a') {
          drop();
        }
        break;
      case 'no runner a':
      case 'never a runner a':
        if (work.reserved?.by === 'a') {
          const next =
            step === 'no runner a' ? provisionFailedAt(work, now) : null;

          if (waitedOutAt(work, now)) {
            drop();
          } else if (next) {
            drop();
            work = next;
          } else {
            skip('provision-failed');
          }
        }
        break;
      case 'the wait ends':
        taken = waiting && waitedOutAt(work, now);

        if (taken) {
          skip('queue-timeout');
        }
        break;
      case 'redrafted':
        taken = status === 'redrafting';

        if (taken) {
          status = 'waiting';
          ended = null;
          whole = null;
          failedLayers = 0;
          redrafts += 1;
          work = newWork(now);
          told.push('queued after a redraft');
        }
        break;
      case 'layers kept':
        taken = status === 'redrafting';

        if (taken) {
          status = 'checked';
          told.push('ended true');
        }
        break;
      case 'checked again':
        taken = trial && !second && status === 'checked';

        if (taken) {
          status = 'waiting';
          ended = null;
          whole = null;
          failedLayers = 0;
          second = true;
          work = newWork(now);
          told.push('queued');
        }
        break;
      case 'deleted':
        if (waiting) {
          const { held } = work;
          drop();

          if (held) {
            work = letGo(work);
            told.push(`let go ${held.by}`);
          }
        }
        break;
    }
  }

  const waiting = status === 'waiting';

  return {
    taken,
    told,
    view: {
      status,
      shows:
        status === 'redrafting'
          ? 'waiting'
          : waiting && waitedOutAt(work, now)
            ? 'skipped'
            : status,
      ended,
      whole,
      failedLayers,
      second,
      mayRecheck: trial && !second && status === 'checked',
      redrafts,
      holder: waiting ? holderAt(work, now) : null,
      attempts: work.attempts,
      reserved: work.reserved ? `runner_${work.reserved.by}` : null,
      free: [
        waiting && freeAt(work, now, 'a'),
        waiting && freeAt(work, now, 'b'),
      ],
      reservable: waiting && reservableAt(work, now),
      overdue: waiting && waitedOutAt(work, now),
    },
  };
};

const TOLD: Readonly<Record<string, string>> = {
  LeasedStackCheckDeleted: 'let go',
  StackCheckLeaseReleased: 'lapsed',
  StackCheckUnclaimed: 'unclaimed',
  StackCheckQueued: 'queued',
  StackCheckRedrafted: 'queued after a redraft',
  StackCheckLayersFailed: 'layers failed',
  StackCheckReservationDropped: 'reservation dropped',
};

const toldAs = (event: DomainEvent): string =>
  event instanceof StackChecked
    ? `ended ${event.passed}`
    : (TOLD[event.constructor.name] ?? event.constructor.name);

oracleProperty({
  id: 'change-review-stack-checks',
  law: {
    statement:
      'One runner at a time checks a stack: for 10 minutes at a time and 65 in all, at most 3 times, and first the runner it is reserved for, for 5 minutes. It is skipped once no runner can be had, or it has waited for more than an hour and no lease runs. Past that hour, a runner that cannot be had only drops its reservation. It shows what the check found: of the whole, and of every layer only where the whole passed. Outside a trial, it is redrafted at most once, when only a layer fails, and then has a new hour and new attempts. A trial is checked once more, from the start, when asked. It tells that it ended once, and shows when, and why where it was skipped. It tells which runner it lets go, where one held it: the one that is done, or the one whose lease ran out once the check goes to another runner, ends or is deleted. It shows as skipped as soon as it has waited too long, and as waiting while its layers are redrawn.',
    authority:
      "stack-check.aggregate.spec.ts: 'records what each layer’s check found', 'judges no layer where the finished change itself fails', 'takes the redrafted layers and waits to be checked afresh', 'starts provisioning afresh once its layers are redrafted', 'waits for a runner once the stack completes, and gives up after a while', 'redrafts at most once', 'names the runner that had it last, and none where nobody did', 'lets go of the runner whose lease ran out once another claims it' and 'only drops the reservation when the pool fails it past the hour'; runner-claim.vo.ts: LEASE_MS is 10 minutes, MAX_LEASE_MS 65 and MAX_ATTEMPTS 3; runner-reservation.vo.ts: CLAIM_WITHIN_MS is 5 minutes; stack-check.aggregate.ts: MAX_REDRAFTS is 1. The unit test it replaces: 'a change stack check under any order of runner, provisioner, sweeper and stack actions'.",
    limits:
      'Two or three steps from each start, with two layers and runners that fit. Which reports are refused, and what is kept of the output and time of a step, are in stack-check.aggregate.spec.ts.',
  },
  owns: [
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.claimedFor',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.renewedFor',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.unclaimedBy',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.recordResult',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.checked',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.skip',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.skipped',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.redrafted',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.retainCheckedLayers',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.rechecking',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.expireWait',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.delete',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.reservedFor',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.unreservedFor',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.provisionFailed',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.claimableAt',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.beingCheckedBy',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.provisionableAt',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.waitExpiredAt',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.recheckable',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.hasWholeResult',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.statusAt',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.failedLayers',
    'src/contexts/change-review/domain/aggregates/stack-check.aggregate.ts#StackCheck.rehydrate',
    'src/contexts/change-review/domain/value-objects/stack-check.vo.ts#checkStatusAt',
    'src/contexts/change-review/domain/value-objects/runner-assignment.vo.ts#RunnerAssignment.restarted',
  ],
  histories: [
    ...(['waiting', 'redrafting', 'claimed'] as const).flatMap((start) =>
      sequences(STEPS, start === 'claimed' ? 3 : 2).map((steps) => ({
        start,
        trial: false,
        steps,
      })),
    ),
    ...(
      [
        'reserved',
        'reserved for more than an hour',
        'on its last attempt',
        'held for an hour',
        'waiting for its fifth runner',
        'redrafted once',
        'redrafted after more than an hour',
      ] as const
    ).flatMap((start) =>
      sequences(STEPS, 2).map((steps) => ({ start, trial: false, steps })),
    ),
    ...(['claimed', 'passed', 'checked again'] as const).flatMap((start) =>
      sequences(STEPS, 2).map((steps) => ({ start, trial: true, steps })),
    ),
  ],
  label: ({ start, trial, steps }) =>
    [`${trial ? 'a trial, ' : ''}${start}`, ...steps].join('; '),
  resolve: (history: History) => history,
  model: owed,
  driver: noting(({ start, trial, steps }, observe) => {
    let now = 0;
    let taken = true;
    let check = StackCheck.begin({
      stackId: ChangeStackId.of('stack-1'),
      runId: RunId.of('run-1'),
      taskId: null,
      teamId: TeamId.of('team_1'),
      trial,
      workspaceId: WorkspaceId.of('ws_1'),
      request: CheckRequest.of('npm test', null),
      stack: RepositoryStack.of({ repository: null, startedAt: at(0) }),
      entries: [],
      now: at(0),
    });

    for (const step of [...ALL_STARTS[start], ...steps]) {
      check.pullEvents();
      taken = true;
      now += isWait(step) ? WAITS[step] : 0;

      try {
        check = applied(check, step, at(now));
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
      steps.length + ALL_STARTS[start].length === 0
        ? []
        : check
            .pullEvents()
            .map((event) =>
              'runner' in event && event.runner instanceof RunnerId
                ? `${toldAs(event)} ${event.runner.value.slice(-1)}`
                : toldAs(event),
            )
            .sort(),
    );
    observe('check', viewed(check, at(now)));
    observe('read back', viewed(readBack(check), at(now)));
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
      'check',
      'one runner at a time',
      seen(observations, 'check'),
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
      corrupt: saying('check', null),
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
