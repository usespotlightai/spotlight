// When Spotlight closes a sandbox, whatever happened to it before.
//
//   for a run; release; ten minutes; drain when due      // → draining
//   the same, a millisecond less                         // → open
//   for a run; retire                                    // → open and retiring, until the run lets go
//   for a run; retire; work goes on; release             // → open
//   warm, on no host; retire warm                        // → removed
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  CLOSING_IT,
  walked,
} from './sandbox-lifecycles';

oracleProperty({
  id: 'sandbox-drains',
  law: {
    statement:
      'An open sandbox closes: once idle for ten minutes with no editor, or for twelve hours with one; once a day old while warm; for a queued run, while it could take a run and is warm, or has a key and no editor; one with a key, when its work is finished, at once or as soon as no run and no editor holds it, unless the work goes on or a run takes it before that; when the run that retires it leaves behind no editor whose lease still runs; and, on a host, at once when a run replaces it or its place does not fit. It drains if a host has it, and is gone if none has. A warm one that is retired before a host has it is removed. In every other case it stays as it is, and one that closed never opens again.',
    authority:
      "sandbox.aggregate.spec.ts: 'drains once it holds no lease for the grace, and not before', 'drains when only editors held it past the editor limit after its last run', 'stays past the idle grace, and drains at the warm age counted from its start', 'drains for a queued run while no run and no editor holds it', 'drains at once when no run or editor holds it', 'waits for the run that holds it, then drains when the run lets go', 'stays open when its work goes on before its run or its editors let go, and keeps servers again', 'never opens again once it drains or is gone, and changes nothing while it does not retire', 'stops retiring when a new run takes it', 'drains when the run that retires it holds its last lease, and ignores a run that does not hold it', 'drains when a run retires it once the lease of its %s ran out, swept or not', and 'is removed when retired before a host starts it, and drains when retired on a host'.",
    limits:
      'Not a sandbox that builds a base, or one that a port forward holds: plain tests cover those. At most two runs, never both at once, two editors and two attempts. The limits are those of the policy in the fakes. That one whose place does not fit drains is what the code does.',
  },
  owns: [
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.retire',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.stayOpen',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.retireRun',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.retireWarm',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.retiredWhenFree',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.isFreeAt',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.drainedForQueuedRun',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.waitsForFollowUpOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.drainedWhenPlaced',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.replacedForRun',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.drainDue',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.drainedWhenDue',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.drain',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.rehydrate',
  ],
  histories: historiesOf(CLOSING_IT),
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
