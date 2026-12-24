// Which run a sandbox takes, and when, whatever happened to it before.
//
//   warm, on a host that reports it; adopt for a run of its line     // → open with the key of the run, held by it
//   the same; hold for that run                                      // → still warm
//   for a run; release; hold for a run of another key                // → still idle
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  TAKING_RUNS,
  walked,
} from './sandbox-lifecycles';

oracleProperty({
  id: 'sandbox-takes-runs',
  law: {
    statement:
      'A sandbox takes a run only while it is open, idle and on a host that is online, reports it and does not stop. A warm one takes a first run of its own line, setup and workspace that has a key, and from then on it has that key and is warm no more. One with a key takes only runs of that key and workspace. One that waits for a host starts on one once, a warm one only where its placement fits and the host does not stop. A run that takes it is the only one that holds it, and it is no longer retiring.',
    authority:
      "sandbox.aggregate.spec.ts: 'takes the next run on its host once ready and idle, and holds it', 'takes the run of its own key and workspace only, on the host that reports it', 'takes a first run once ready, and the run\u2019s key adopts it', 'is adopted at most once, and never while it starts, by a keyless run or by another workspace', 'is adopted by no run of another line, or of no line', 'starts only on a host that offers its placement', 'starts on no host that stops' and 'stops retiring when a new run takes it'.",
    limits:
      'Not a sandbox that builds a base, or one that a port forward holds: plain tests cover those. At most two runs, two editors and two attempts. A run that starts a sandbox on its host is taken as it comes: its key and workspace are for the caller to check.',
  },
  owns: [
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.startForRun',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.request',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.requestWarm',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.placeOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.placeWarmOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.placedOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.holdRunFor',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.adoptFor',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.holdRun',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.takesRunOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.takesFirstRunOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.isReadyOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.statusOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.statusFrom',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.warmFits',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.warmFitsOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.rehydrate',
  ],
  histories: historiesOf(TAKING_RUNS),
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
