// Since when a changed station config is live, and until when a pattern's own search waits for the runs on it.
//
//   the last three runs are on it, the one before is not    // → live since the first of the three
//   the newest run is on another config                     // → not known to be live
//   Spotlight sees the change at once                       // → its search waits a week
//   Spotlight sees it six and a half days late              // → it waits one more day
import {
  firstRunOn,
  outsideChangeDefersUntil,
} from '@maintenance/domain/services/outside-change';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- The runs of the station, and when Spotlight sees the change ----

const CONFIGS = ['the new config', 'the old config', 'not known'] as const;

type Config = (typeof CONFIGS)[number];

interface History {
  // The oldest run first, one each hour.
  readonly runs: readonly Config[];
  // Hours after the last of them.
  readonly seenAfter: number;
}

const HISTORIES: readonly History[] = sequences(CONFIGS, 5).flatMap((runs) =>
  [0, 24, 143, 144, 145, 400].map((seenAfter) => ({ runs, seenAfter })),
);

interface Expected {
  readonly liveSince: number | null;
  readonly waitsUntil: number | null;
}

// ---- The model, in hours after the first run ----

const expectedOf = ({ runs, seenAfter }: History): Expected => {
  const before = runs
    .map((each) => each !== 'the new config')
    .lastIndexOf(true);
  const liveSince = before + 1;

  if (liveSince === runs.length) {
    return { liveSince: null, waitsUntil: null };
  }

  const seen = runs.length - 1 + seenAfter;
  const week = 7 * 24;

  return {
    liveSince,
    waitsUntil: seen - liveSince > week - 24 ? seen + 24 : liveSince + week,
  };
};

// ---- The driver ----

const START = Date.parse('2026-12-01T10:00:00.000Z');

const HOUR_MS = 3_600_000;

const FINGERPRINTS = {
  'the new config': 'config_new',
  'the old config': 'config_old',
  'not known': null,
} as const;

const hourOf = (at: Date): number => (at.getTime() - START) / HOUR_MS;

oracleProperty({
  id: 'maintenance-outside-change-waits',
  law: {
    statement:
      'A station config that no pull request dates is live since the first of the newest runs that are all on it; when the newest run is on another config, or on one not known, it is not known to be live. A pattern’s own search waits for the runs on the change until a week after it went live, and at least a day after Spotlight saw it.',
    authority:
      "outside-change.spec.ts: 'waits a week from when the change went live, and a day at least from when Spotlight saw it' and 'is the first of the newest runs on it that no run on another followed'.",
    limits:
      'At most five runs, one each hour. For which patterns the change counts is in the oracle maintenance-outside-change-aim, and what ends the wait sooner in outside-changes.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/outside-change.ts#firstRunOn',
    'src/contexts/maintenance/domain/services/outside-change.ts#outsideChangeDefersUntil',
  ],
  histories: HISTORIES,
  label: ({ runs, seenAfter }) =>
    `runs on ${runs.join(', ')}; seen ${seenAfter} hours after`,
  model: expectedOf,
  driver: noting(({ runs, seenAfter }, observe) => {
    const liveSince = firstRunOn(
      runs
        .map((each, at) => ({
          beganAt: new Date(START + at * HOUR_MS),
          agentFingerprint: FINGERPRINTS[each],
        }))
        .reverse(),
      'config_new',
    );
    const seenAt = new Date(START + (runs.length - 1 + seenAfter) * HOUR_MS);

    observe('live since', liveSince && hourOf(liveSince));
    observe(
      'waits until',
      liveSince && hourOf(outsideChangeDefersUntil(liveSince, seenAt)),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'live since',
      'since the first of the newest runs on it',
      seen(observations, 'live since'),
      expected.liveSince,
    ) ??
    differs(
      'waits until',
      'a week, and a day at least',
      seen(observations, 'waits until'),
      expected.waitsUntil,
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
      name: 'a config no run is on is live',
      law: 'since the first of the newest runs on it',
      history: { enumerated: 0 },
      corrupt: saying('live since', 0),
    },
    {
      name: 'a search waits on no change',
      law: 'a week, and a day at least',
      history: { enumerated: 0 },
      corrupt: saying('waits until', 24),
    },
  ],
});
