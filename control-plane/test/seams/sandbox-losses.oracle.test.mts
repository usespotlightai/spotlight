// When a sandbox is gone, and when it is forgotten, whatever happened to it before.
//
//   for a run; 90 seconds with no word of its host; stranded     // → gone, with the lease of its run
//   gone; a day; purge                                           // → removed
//   gone; dropped by its host                                    // → gone since the first time
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  expectedOf,
  historiesOf,
  labelOf,
  LOSING_IT,
  walked,
} from './sandbox-lifecycles';

oracleProperty({
  id: 'sandbox-losses',
  law: {
    statement:
      'A sandbox on a host is gone once that host drops it, is silent for 90 seconds, is unknown and its pool deleted, or does not report it a minute or more after it started. Word of another host changes nothing. It is gone from one time on, keeps its holders until they let go, and is removed a day after that time, not before.',
    authority:
      "sandbox.aggregate.spec.ts: 'is gone once the host it is on stops reporting it, and ignores another host', 'gives a sandbox a minute to appear in its host\u2019s report before it counts as gone', 'is lost when its host is silent past the online window, and kept while the host is online', 'is purged once it has been gone for a day, not before' and 'does not drain twice and is never drained once gone'.",
    limits:
      'An unknown host whose pool still exists has 90 seconds to come back while a run works in the sandbox: see sandbox-host-departures. Not a sandbox that builds a base, or one that a port forward holds: plain tests cover those. At most two runs, two editors and two attempts.',
  },
  owns: [
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.droppedBy',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.strandedOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.unreportedOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.unreportedStartedBefore',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.lost',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.isLiveOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.isExpiredAt',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.goneBefore',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.rehydrate',
    'src/contexts/runners/domain/aggregates/runner-host.aggregate.ts#RunnerHost.reportsSandbox',
    'src/contexts/runners/domain/aggregates/runner-host.aggregate.ts#RunnerHost.isOnlineAt',
    'src/contexts/runners/domain/aggregates/runner-host.aggregate.ts#RunnerHost.isOnline',
    'src/contexts/runners/domain/aggregates/runner-host.aggregate.ts#RunnerHost.onlineCutoff',
  ],
  histories: historiesOf(LOSING_IT),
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
