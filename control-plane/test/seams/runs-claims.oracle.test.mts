// Who holds a run and for how long, whatever two runners, the sweeper and people do.
//
//   a claims, 59 s pass, swept          // → refused, still held by a
//   a claims, 60 s pass, swept, b claims  // → held by b for 60 s more
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  ALL_STEPS,
  distinct,
  type History,
  labelOf,
  lifeByRule,
  lifeLived,
  only,
  ORDERERS,
  type Step,
} from './run-lives';

const CLAIMED: readonly Step[] = ['a claims'];
const LEFT_WAITING: readonly Step[] = ['reserved for b', '5 min pass'];

// What decides who holds a run, by either runner.
const HOLDING: readonly Step[] = [
  'reserved for b',
  'a claims',
  'b claims',
  'a renews',
  'b renews',
  'a starts',
  'a gives it back',
  'b gives it back',
  'a gets no answer from its hooks',
  'a times out',
  'b times out',
  'a hands over',
  'b completes',
  '5 s pass',
  '59 s pass',
  '60 s pass',
  '5 min pass',
  'swept',
  'answered',
  'stopped',
];

const held = only(
  'taken',
  'state',
  'runner',
  'leasedUntil',
  'reservedFor',
  'ranOn',
  'tells',
);

oracleProperty({
  id: 'runs-claims',
  law: {
    statement:
      'A run has a lease exactly while it is claimed: 60 seconds from its claim or its last renewal. Only the runner that claimed it acts on it, and only until it leaves that runner. While it is reserved for a runner no other claims it, for five minutes at most. It is reserved only on the queue, for one at a time, and not while it waits after unanswered hooks. It tells that the runner reserved for it is let go once another claims it or it is cancelled. It is claimed only off the queue, and after unanswered hooks only once its wait is over. The sweeper takes it from its runner only once its lease has run out. On the queue or suspended it has no runner. Once ended it has no lease, and names a runner only if that one ended it, or was lost while it was asked to stop. It keeps the pool of the last runner that claimed it from one.',
    authority:
      "run.aggregate.spec.ts: 'takes a claimant and a lease when claimed', 'cannot be claimed twice', 'cannot expire its lease while the lease is still valid', 'lets the runner that leases it push the lease out', 'rejects a lease renewal from a runner that does not lease it', 'lets nobody but its runner act on it', 'is unclaimed only by the runner that claimed it', 'cannot be claimed while it waits out its back-off', 'reserves itself for the provisioned runner for five minutes', 'rejects another runner while the reservation is active', 'lets another runner take it once the reservation expires, releasing the runner reserved', 'releases its provisioned runner when cancelled', 'keeps where it ran before when a runner whose pool or trust is gone claims it again', and 'was worked by nobody while it waits'. The runner named by a run that was lost while asked to stop, and the 60 seconds, are the code's own.",
    limits:
      'Two runners of one workspace and a run without secrets, and reservations for one of them, none dropped by its pool or by failed provisioning. Time never goes back.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.claim',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.reservedFor',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.isReservedAt',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.backOnTheQueue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.requeue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.renewLease',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.expireLease',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.leaseExpired',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.leasedTo',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.leaseFrom',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.unclaimedBy',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.askedAPersonBy',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.complete',
  ],
  histories: distinct([
    ...sequences(HOLDING, 3).map((steps): History => ({
      by: 'a task',
      steps: [...CLAIMED, ...steps],
    })),
    ...ORDERERS.flatMap((by) =>
      [[], CLAIMED, LEFT_WAITING, [...CLAIMED, 'stopped' as const]].flatMap(
        (first) =>
          sequences(ALL_STEPS, 2).map((steps): History => ({
            by,
            steps: [...first, ...steps],
          })),
      ),
    ),
  ]),
  label: labelOf,
  resolve: (history: History) => history,
  model: (history) => held(lifeByRule(history)),
  driver: noting((history, observe) => {
    observe('held', held(lifeLived(history)));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'held',
      'is held by its runner while its lease lasts',
      seen(observations, 'held'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nobody holds it',
      law: 'is held by its runner while its lease lasts',
      history: { enumerated: 1 },
      corrupt: saying('held', []),
    },
  ],
});
