// Whether a pool lets another runner in, whatever runners and sandboxes it has.
//
//   a pool of 1: a run starts; another asks                          // → the pool is full
//   the same, and the run ended: a runner enters its idle sandbox    // → in, still one slot
//   and a second one enters it                                       // → the pool is full
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  ADMITTING,
  walked,
} from './runner-slot-walks';

oracleProperty({
  id: 'runner-slot-admission',
  law: {
    statement:
      'A pool that is neither disabled nor deleted lets a runner in exactly when, with it, no more slots are taken than the pool may run at once. Each runner that is alive takes one, and so does each idle sandbox that none of them entered. So the first runner to enter an idle sandbox takes no slot more, and a second one does. A runner enters only a sandbox that could take a run.',
    authority:
      "pool-occupancy.vo.spec.ts: 'counts an idle sandbox and the runner that enters it as one' and 'counts every runner and every idle sandbox no runner enters'. runner-pool.aggregate.spec.ts: 'gives a runner that enters an idle sandbox the slot of that sandbox'.",
    limits:
      'At most three sandboxes and three runners, all of one pool on one host that stays online. A pool of one to four runs, for hosts that pull from it. Runners work on runs only. A pool with no limit, one that is disabled or deleted, and one of the other mode than the caller asks for are in runner-pool.aggregate.spec.ts.',
  },
  owns: [
    'src/contexts/runners/domain/aggregates/runner-pool.aggregate.ts#RunnerPool.capacity',
    'src/contexts/runners/domain/value-objects/pool-occupancy.vo.ts#PoolOccupancy.of',
    'src/contexts/runners/domain/value-objects/pool-occupancy.vo.ts#PoolOccupancy.taken',
    'src/contexts/runners/domain/value-objects/pool-occupancy.vo.ts#PoolOccupancy.entering',
    'src/contexts/runners/domain/aggregates/runner.aggregate.ts#Runner.isAlive',
  ],
  histories: historiesOf(ADMITTING),
  label: labelOf,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('steps', walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'who holds a slot after each step',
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
      law: 'who holds a slot after each step',
      history: { enumerated: 0 },
      corrupt: saying('steps', []),
    },
  ],
});
