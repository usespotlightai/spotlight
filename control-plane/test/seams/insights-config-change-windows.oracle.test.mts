// When the outcome of a config change closes, and when it is announced. It measures the first ten runs after the
// change, and looks up its pull request at the same time.
//
//   ten runs, pull request found      // → closed, then concluded
//   pull request found, ten runs      // → the same
//   ten runs, but the first may still get a verdict  // → it waits
import {
  ConfigChangeOutcome,
  type OutcomeSample,
} from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { MeasuredRun } from '@insights/domain/services/change-outcome-verdicts';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const CHANGED = Date.UTC(2026, 10, 10, 12);
const minutes = (count: number): Date => new Date(CHANGED + count * 60_000);
const WAITS_UNTIL = minutes(10_000);

const runAt = (minute: number): MeasuredRun => ({
  runId: RunId.of(`run ${minute}`),
  beganAt: minutes(minute),
  size: 'small',
  followUps: 0,
  sentBackOrHeld: false,
  succeeded: true,
  cost: null,
  asked: false,
  runTimeMs: 1000,
});

// The runs after the change that have a verdict, whether one before them still waits for its own, and whether a
// newer change took effect.
const SAMPLES = {
  'four runs': { runs: 4, waits: false, superseded: false },
  'ten runs': { runs: 10, waits: false, superseded: false },
  'ten runs, one waits': { runs: 10, waits: true, superseded: false },
  'four runs, superseded': { runs: 4, waits: false, superseded: true },
  'four runs, one waits, superseded': {
    runs: 4,
    waits: true,
    superseded: true,
  },
} as const;

const STEPS = [
  'four runs',
  'ten runs',
  'ten runs, one waits',
  'four runs, superseded',
  'four runs, one waits, superseded',
  'found',
  'found none',
] as const;

type Step = (typeof STEPS)[number];

const isSample = (step: Step): step is keyof typeof SAMPLES => step in SAMPLES;

const sampleOf = (step: keyof typeof SAMPLES): OutcomeSample => {
  const { runs, waits, superseded } = SAMPLES[step];
  const measured = Array.from({ length: runs }, (_, index) => runAt(index + 1));

  return {
    before: [],
    restored: [],
    // One before the change took effect, which never counts.
    after: [
      ...measured.map((each) => ({
        ...each,
        measured: each,
        waitsUntil: null,
      })),
      { ...runAt(-1), measured: runAt(-1), waitsUntil: null },
      ...(waits
        ? [{ ...runAt(0.5), measured: null, waitsUntil: WAITS_UNTIL }]
        : []),
    ].reverse(),
    superseded,
  };
};

// After one, five and thirty minutes it looks again, and then gives up.
const LOOKUPS = 4;

const expectedOf = (steps: readonly Step[]) => {
  let window: 'collecting' | 'closed' | 'superseded' = 'collecting';
  let collected = 0;
  let waits = false;
  let lookups = 0;
  let found = false;
  const told: string[] = [];
  const settled = () => found || lookups >= LOOKUPS;

  for (const step of steps) {
    if (isSample(step)) {
      if (window !== 'collecting') {
        continue;
      }

      const sample = SAMPLES[step];

      collected = sample.runs;
      waits = sample.waits;

      if (!sample.waits && (sample.runs === 10 || sample.superseded)) {
        window = sample.runs === 10 ? 'closed' : 'superseded';
        told.push('config-change-outcome.closed');
        if (settled()) {
          told.push('config-change-outcome.concluded');
        }
      }
    } else if (!settled()) {
      lookups += 1;
      found = step === 'found';
      if (settled() && window !== 'collecting') {
        told.push('config-change-outcome.concluded');
      }
    }
  }

  return { window, collected, waits, lookups, found, told };
};

oracleProperty({
  id: 'insights-config-change-windows',
  law: {
    statement:
      'An outcome closes once over the first ten runs after the change that have a verdict, or over fewer once a newer change took effect, but never while an earlier run can still get one. It looks up its pull request until it finds one, four times at most. It concludes once, when it is closed and done looking, whichever comes first.',
    authority:
      "config-change-outcome.aggregate.spec.ts: 'waits for a late label on an early run, and closes over the first runs once it has it', 'closes as superseded, with partial numbers and no verdict, once a newer change took effect and its runs are settled', 'keeps its verdicts once closed', 'looks up again 1, 5 and 30 minutes after it finds none, and then gives up', and 'concludes once closed and settled, in either order, and only once'.",
    limits:
      'Not which verdict it gives, nor a run of the new config that ends late and began sooner.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/config-change-outcome.aggregate.ts#ConfigChangeOutcome.measured',
    'src/contexts/insights/domain/aggregates/config-change-outcome.aggregate.ts#ConfigChangeOutcome.linkedBy',
    'src/contexts/insights/domain/aggregates/config-change-outcome.aggregate.ts#ConfigChangeOutcome.linked',
    'src/contexts/insights/domain/aggregates/config-change-outcome.aggregate.ts#ConfigChangeOutcome.concluded',
    'src/contexts/insights/domain/services/change-outcome-verdicts.ts#windowRunsOf',
  ],
  histories: [
    ...sequences(STEPS, 3),
    // Looking for the last times.
    ...sequences(STEPS, 2).map((steps): readonly Step[] => [
      'found none',
      'found none',
      'found none',
      ...steps,
    ]),
  ],
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model: expectedOf,
  driver: noting((steps, observe) => {
    const opened = ConfigChangeOutcome.opened({
      id: ConfigChangeOutcomeId.of('outcome_1'),
      station: {
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      },
      change: {
        before: ConfigFingerprint.of('a'.repeat(64)),
        after: ConfigFingerprint.of('b'.repeat(64)),
        firstRunId: RunId.of('run 0'),
        tookEffectAt: minutes(0),
      },
      pullRequest: null,
      commit: SourceCommit.of({
        repository: 'acme/config',
        sha: 'c'.repeat(40),
      }),
    });
    const outcome = steps.reduce(
      (kept, step, index) =>
        isSample(step)
          ? kept.measured(sampleOf(step), minutes(100 + index))
          : kept.linkedBy(
              step === 'found'
                ? [
                    {
                      url: PullRequestUrl.of(
                        'https://github.com/acme/config/pull/7',
                      ),
                      merged: true,
                    },
                  ]
                : [],
              minutes(100 + index),
            ),
      opened,
    );

    observe('outcome', {
      window: outcome.window,
      collected: outcome.collected,
      waits: outcome.remeasureAt !== null,
      lookups: outcome.link.lookups,
      found: outcome.pullRequest !== null,
      told: outcome
        .pullEvents()
        .map((each) => each.kind)
        .filter((each) => each !== 'config-change-outcome.opened'),
    });
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'closes and concludes once',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the outcome is lost',
      law: 'closes and concludes once',
      history: { enumerated: 1 },
      corrupt: saying('outcome', null),
    },
  ],
});
