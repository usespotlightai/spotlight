// Which sandbox makes room for a queued run, whatever holds the slots of the host.
//
//   a host of 2 with two warm sandboxes                       // → the older one drains
//   the same, while one drains already                        // → none more
//   a host of 2 with one warm sandbox                         // → none, a slot is free
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  DRAINING,
  walked,
} from './runner-slot-walks';

oracleProperty({
  id: 'runner-slot-drains',
  law: {
    statement:
      'For a queued run, a sandbox drains only when every slot of its host is taken and none on it drains yet. It is the oldest warm one that could take its first run, or else, of those kept for a follow-up that no editor holds, the one idle the longest. Of two idle as long, it is the older one, and of two as old, the one with the lesser id.',
    authority:
      "warm-slots.spec.ts: 'drains the oldest ready warm sandbox once its host has no free slot', 'drains the sandbox idle the longest once its host has no free slot and holds no warm one', 'drains a warm sandbox before an idle one, and never one an editor holds', 'drains nothing while its host has a free slot' and 'drains nothing more while a sandbox on its host drains'. The older of two idle as long, and the lesser id of two as old, are longestIdleFirst and oldestFirst in warm-slots.ts.",
    limits:
      'At most three sandboxes and three runners, all of one pool on one host that stays online. Hosts of one to three slots. Not a sandbox that builds a base, or one that a port forward holds. Runners work on runs only.',
  },
  owns: [
    'src/contexts/runners/domain/services/warm-slots.ts#WarmSlots.toDrainForQueuedRun',
    'src/contexts/runners/domain/services/host-slot-holders.ts#HostSlotHolders.on',
    'src/contexts/runners/domain/services/host-slot-holders.ts#HostSlotHolders.taken',
    'src/contexts/runners/domain/services/host-slot-holders.ts#HostSlotHolders.freeIn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.takesFirstRunOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.waitsForFollowUpOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.drainedForQueuedRun',
  ],
  histories: historiesOf(DRAINING),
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
