// Who works in each sandbox when several runners wait in it for a run.
//
//   two runners wait in a warm sandbox; one takes a run        // → that one works in it
//   the other takes a run                                      // → it gets none, and leaves
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  WORKING,
  walked,
} from './runner-slot-walks';

oracleProperty({
  id: 'runner-slot-runs',
  law: {
    statement:
      'However many runners wait in a sandbox, one run at most holds it and one runner at most works in it. The first to take a run gets it, and any later one leaves with none until that run ended. Its slots pass over with it: the working runner holds the slot of the sandbox until its run ends, and then the sandbox holds it.',
    authority:
      "host-slot-holders.spec.ts: 'lets a runner that works in an idle sandbox hold its slot instead of the sandbox' and 'lets an idle sandbox hold the slot of the runner that waits in it for a run'. sandbox.aggregate.spec.ts: 'takes the next run on its host once ready and idle, and holds it'. That one runner works in a sandbox is from the title of the generated test that this law replaces.",
    limits:
      'At most two sandboxes and three runners, all of one pool on one host that stays online. The driver, like the claim handler, lets a runner claim its run only once the sandbox holds that run.',
  },
  owns: [
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.holdRunFor',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.adoptFor',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.releaseRun',
    'src/contexts/runners/domain/aggregates/runner.aggregate.ts#Runner.claim',
    'src/contexts/runners/domain/aggregates/runner.aggregate.ts#Runner.ended',
    'src/contexts/runners/domain/aggregates/runner.aggregate.ts#Runner.release',
    'src/contexts/runners/domain/services/host-slot-holders.ts#HostSlotHolders.on',
    'src/contexts/runners/domain/value-objects/pool-occupancy.vo.ts#PoolOccupancy.of',
  ],
  histories: historiesOf(WORKING),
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
