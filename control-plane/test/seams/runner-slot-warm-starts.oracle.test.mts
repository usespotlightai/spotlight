// Whether a host may start a warm sandbox, whatever holds its slots.
//
//   a host of 2: a warm sandbox is requested, and starts       // → one slot stays free
//   a second one is requested                                  // → it does not start
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  STARTING_WARM,
  walked,
} from './runner-slot-walks';

oracleProperty({
  id: 'runner-slot-warm-starts',
  law: {
    statement:
      'A runner that asks starts a requested warm sandbox exactly when a slot of the host stays free after it. On a host, a run takes a slot, and so does a runner that waits in a sandbox that is not idle. An idle sandbox takes one, whoever waits in it. A runner that waits in no sandbox takes none.',
    authority:
      "warm-slots.spec.ts: 'has room for a warm sandbox only while a slot stays free past the one the claim holds'. host-slot-holders.spec.ts: 'lets a host\u2019s open claim hold no slot', 'gives an idle sandbox one slot however many runners wait in it' and 'counts a runner that waits in a sandbox that is not idle'.",
    limits:
      'At most three sandboxes and three runners, all of one pool on one host that stays online. Hosts of one to four slots. Runners work on runs only. Which of two requested sandboxes starts first is not a rule: the first in the list does.',
  },
  owns: [
    'src/contexts/runners/domain/services/warm-slots.ts#WarmSlots.roomForWarm',
    'src/contexts/runners/domain/services/host-slot-holders.ts#HostSlotHolders.on',
    'src/contexts/runners/domain/services/host-slot-holders.ts#HostSlotHolders.taken',
    'src/contexts/runners/domain/services/host-slot-holders.ts#HostSlotHolders.freeIn',
    'src/contexts/runners/domain/aggregates/runner.aggregate.ts#Runner.isOpenClaimAt',
    'src/contexts/runners/domain/aggregates/runner.aggregate.ts#Runner.waitsInOneOf',
  ],
  histories: historiesOf(STARTING_WARM),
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
