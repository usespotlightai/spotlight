// Who holds a sandbox, and since when it is idle, whatever happened to it before.
//
//   for a run; archive attempt 1; release the run        // → held by the archive, not idle
//   the same; two minutes; sweep leases                  // → idle from the sweep
//   for a run; archive attempt 1; archive attempt 2      // → attempt 1 still holds it
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  HOLDING_IT,
  walked,
} from './sandbox-lifecycles';

oracleProperty({
  id: 'sandbox-leases',
  law: {
    statement:
      'A sandbox is idle exactly while no run and no archive holds it: from when the last of all its holders let go, or from when its last run or archive did while editors stay. Only the run that holds a sandbox with a key takes its archive lease, for one attempt. Another attempt gets it, or the lease goes, only when that attempt gives it up or did not renew it for two minutes. Each editor of an open sandbox that is not warm has one lease, for two minutes from its last word. A lease that ran out goes when the leases are swept, or the archive lease is taken or renewed. A retiring sandbox closes once no run and no editor holds it.',
    authority:
      "sandbox.aggregate.spec.ts: 'takes the lease only from the run that holds it, or renews it', 'holds the lease for one attempt: no renewal or second hold of another, nor of one that expired', 'takes no archive lease when it has no key, and holds none beside another run', 'drops an archive lease nobody renewed, and is idle from then', 'takes one lease per connection, renewed in place, and stays idle for runs', 'counts the grace from the moment its last editor leaves' and 'waits for its editors, and drains when the last one leaves or its lease expires'.",
    limits:
      'Not a sandbox that builds a base, or one that a port forward holds: plain tests cover those. At most two runs, two editors and two attempts. That a lease can still be given up by its holder after it ran out, until a sweep, is what the code does.',
  },
  owns: [
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.releaseRun',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.holdArchiveOf',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.renewArchiveOf',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.releaseArchiveOf',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.holdAttached',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.releaseAttached',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.withoutExpiredLeases',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.withArchiveLease',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.withLeases',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.releasedTo',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.retiredWhenFree',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.rehydrate',
    'src/contexts/runners/domain/value-objects/sandbox-lease.vo.ts#SandboxLease.expiredAt',
  ],
  histories: historiesOf(HOLDING_IT),
  label: labelOf,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('steps', walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'what the sandbox is after each step',
      seen(observations, 'steps'),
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
      name: 'nothing is known of a step',
      law: 'what the sandbox is after each step',
      history: { enumerated: 0 },
      corrupt: saying('steps', []),
    },
  ],
});
