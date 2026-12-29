// What slow setup and wasted lookups say while the runs of a station cannot be read.
//
//   27 days after the fix  // → still waiting, as far as before
//   28 days after the fix  // → incomparable
import {
  slowSetupFindings,
  slowSetupSettling,
} from '@maintenance/domain/services/usage-detectors/slow-setup';
import {
  wastedOrderFindings,
  wastedOrderSettling,
} from '@maintenance/domain/services/usage-detectors/wasted-order';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { DAY_MS, NOW, STATION } from './maintenance-usage-runs.mjs';

const DETECTORS = {
  'slow-setup': { find: slowSetupFindings, settle: slowSetupSettling },
  'wasted-order': { find: wastedOrderFindings, settle: wastedOrderSettling },
} as const;

const READS = {
  'not digested yet': { kind: 'undigested' },
  'too many to read': { kind: 'cut', cap: { most: 10, of: 'runs' } },
} as const;

const PROGRESS = {
  'no runs yet': { runs: 0, tasks: null, waitingFor: 'runs' },
  '7 runs': { runs: 7, tasks: null, waitingFor: 'runs' },
  '10 runs on one task': {
    runs: 10,
    tasks: null,
    waitingFor: 'another-task',
  },
} as const;

const BOUND_MS = 28 * DAY_MS;
const SINCE_FIX = {
  'as it was fixed': 0,
  'just before 28 days': BOUND_MS - 1,
  '28 days after': BOUND_MS,
  '40 days after': 40 * DAY_MS,
} as const;

const findingOf = (detector: keyof typeof DETECTORS): UsageFinding =>
  UsageFinding.found({
    detector,
    stationId: STATION.id,
    subject: detector === 'wasted-order' ? 'search UserService' : null,
    proposal: 'Change it',
    summary: 'Found before the fix',
    measure: { value: 80, threshold: 50, unit: '%', currency: null },
    runs: 10,
    tasks: 3,
    from: NOW,
    to: NOW,
    agentFingerprint: null,
    facts: [],
    prose: null,
    examples: [],
    namedTasks: [],
  });

const FINDS_NOTHING = 'nothing is measured while the runs cannot be read';
const SETTLES = 'the progress stays as it was, until 28 days after the fix';

oracleProperty({
  id: 'maintenance-unread-runs',
  law: {
    statement:
      'While the runs of a station are not digested yet, or are too many to read, slow setup and wasted lookups are not measured. A fix of them keeps the progress it had, and from 28 days after the fix nothing can be said of it.',
    authority:
      "slow-setup.spec.ts: 'measures nothing while the station is cut or not yet digested'. wasted-order.spec.ts: 'gives up as incomparable when 28 days after the fix pass without such a window, or the digests could not be read'. That the progress stays as it was is the code's own.",
    limits: 'What makes the runs too many to read is decided elsewhere.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#slowSetupFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#slowSetupSettling',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#wastedOrderFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#wastedOrderSettling',
  ],
  histories: (['slow-setup', 'wasted-order'] as const).flatMap((detector) =>
    (['not digested yet', 'too many to read'] as const).flatMap((read) =>
      (['no runs yet', '7 runs', '10 runs on one task'] as const).flatMap(
        (progress) =>
          (
            [
              'as it was fixed',
              'just before 28 days',
              '28 days after',
              '40 days after',
            ] as const
          ).map((since) => ({ detector, read, progress, since })),
      ),
    ),
  ),
  label: ({ detector, read, progress, since }) =>
    `${detector}: ${read}, ${progress}, ${since}`,
  resolve: (history) => history,
  model: ({ progress, since }) =>
    since === 'as it was fixed' || since === 'just before 28 days'
      ? { kind: 'waiting', progress: PROGRESS[progress] }
      : { kind: 'incomparable' },
  driver: noting(({ detector, read, progress, since }, observe) => {
    const { find, settle } = DETECTORS[detector];

    observe('found', find({ station: STATION, read: READS[read], now: NOW }));
    observe(
      'settling',
      settle({
        station: STATION,
        read: READS[read],
        finding: findingOf(detector),
        progress: PROGRESS[progress],
        fixingSince: NOW,
        now: new Date(NOW.getTime() + SINCE_FIX[since]),
      }),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('found', FINDS_NOTHING, seen(observations, 'found'), {
      kind: 'unmeasured',
    }) ??
    differs('settling', SETTLES, seen(observations, 'settling'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it finds nothing instead of not measuring',
      law: FINDS_NOTHING,
      history: { enumerated: 1 },
      corrupt: saying('found', { kind: 'measured', findings: [] }),
    },
    {
      name: 'it gives up at once',
      law: SETTLES,
      history: { enumerated: 1 },
      corrupt: saying('settling', { kind: 'incomparable' }),
    },
  ],
});
