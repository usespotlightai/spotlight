import {
  barReadingOf,
  type CalibrationBorderline,
  type CalibrationShortfall,
  type CalibrationSide,
  type ClaimMiss,
  type Counted,
} from '@replays/domain/services/replay-calibration';
import type { SetHealth } from '@replays/domain/services/set-health';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import type { SentBackMeasure } from '@replays/domain/value-objects/sent-back-measure';

export type SearchWarning =
  | { readonly kind: 'noise-unmeasured' }
  | {
      // Two replays of the same task disagree clearly more often than A/A discordance allows.
      readonly kind: 'noisy';
      readonly discordantTasks: number;
      readonly pairedTasks: number;
      readonly maxDiscordance: number;
    }
  | { readonly kind: 'saturated'; readonly rate: number }
  | {
      readonly kind: 'judge-unstable';
      readonly agreement: number;
      readonly compared: number;
      // When the replay read ended, and the newer one the station reads whose runs are not judged twice yet; absent on warnings raised before DOP-76.
      readonly readAt?: string;
      readonly newerAt?: string | null;
      // Read under a config live before this one, and whether a calibration judging runs twice reads the live one now; absent before DOP-77.
      readonly earlierConfig?: boolean;
      readonly measuring?: boolean;
      // Second verdicts still to come, so the figures may change; absent on warnings raised before they were counted.
      readonly pending?: number;
    }
  | {
      readonly kind: 'flaky-checks';
      readonly flaky: number;
      readonly rechecked: number;
    }
  | {
      readonly kind: 'replay-off-live';
      readonly shortfalls: readonly CalibrationShortfall[];
      readonly success: number;
      readonly discordance: number;
      readonly runs: number;
      readonly succeeded: number;
      readonly pairedTasks: number;
      readonly sentBackRuns: number;
      readonly sentBackSucceeded: number;
      readonly sentBackMeasure: SentBackMeasure;
      readonly uncorrectedTasks: number;
      readonly sentBackTasks: number;
      /** The sides the reading decided on; a side with too few tasks is left out. */
      readonly sidesRead: readonly CalibrationSide[];
      readonly missedClaims: readonly ClaimMiss[];
      readonly referenceMisses: number;
      // Replays the reading left out because they never reached the agent; absent before R11-P3-14.
      readonly unreachedRuns?: number;
      // Sent-back runs the reading left out because their only fault was a conflict with the base; absent before R11-P3-47.
      readonly conflictOnlyRuns?: number;
      // First runs the reading left out because they came back with nothing faulting their own change; absent before R11-P3-49.
      readonly unattributedRuns?: number;
      readonly minSuccess: number;
      readonly maxSentBackSuccess: number;
      readonly maxDiscordance: number;
      readonly minSideTasks: number;
    }
  | {
      // Calibrated with a caveat: each figure that misses its bar does so within its sampling error.
      readonly kind: 'replay-borderline';
      readonly borderlines: readonly CalibrationBorderline[];
      // Replays the reading left out because they never reached the agent; absent before R11-P3-14.
      readonly unreachedRuns?: number;
      // Sent-back runs the reading left out because their only fault was a conflict with the base; absent before R11-P3-47.
      readonly conflictOnlyRuns?: number;
      // First runs the reading left out because they came back with nothing faulting their own change; absent before R11-P3-49.
      readonly unattributedRuns?: number;
      readonly minSuccess: number;
      readonly maxSentBackSuccess: number;
      readonly maxDiscordance: number;
    }
  | {
      // A/A discordance misses its bar clearly, but the noise sits on the pattern's own tasks, which a fix for it may remove.
      readonly kind: 'replay-noise-on-pattern';
      readonly inside: Counted;
      readonly outside: Counted;
      readonly maxDiscordance: number;
    }
  | {
      // The reading misses its bars only on accepted runs older than the team's standard, whose replays fail the pattern's own claim alone: the pattern's search reads them off the accepted side (R11-P1-69).
      readonly kind: 'replay-claim-on-pattern';
      readonly claim: string;
      readonly since: Date;
      readonly olderRuns: number;
    }
  | {
      // The station's judge changed since its last calibration, which read the config before it.
      readonly kind: 'replay-previous-judge';
      readonly measuredAt: Date;
    }
  | {
      // No reading of the live config that tracks live: none yet, one of too few tasks, or one off live a search went on anyway.
      readonly kind: 'replay-unread';
    }
  | {
      readonly kind: 'replay-uncalibrated';
      /** Distinct tasks the reading scored twice, read against minTasks; off-live's pairedTasks counts A/A pairs (DOP-78). */
      readonly pairedTasks: number;
      readonly minTasks: number;
      readonly tasks: number;
      readonly minSideTasks: number;
      /** Tasks of the set people accepted as the station’s first run left the work. */
      readonly uncorrectedTasks: number;
      /** Tasks of the set whose first run at the station people sent back or corrected. */
      readonly sentBackTasks: number;
      /** A replay already measured the live config on too few tasks; only a new calibration replaces that reading. */
      readonly measured: boolean;
      /** The question the judge asks of the set's replays; absent on warnings written before Spotlight kept it. */
      readonly question?: ReferenceQuestion;
      // First runs the reading left out: sent back only for a conflict with the base, or came back with nothing faulting their own change; absent before R11-P3-49.
      readonly conflictOnlyRuns?: number;
      readonly unattributedRuns?: number;
    }
  | {
      readonly kind: 'no-headroom';
      readonly gain: number;
      readonly low: number;
      readonly high: number;
      readonly answered: number;
    };

type NoiseStandard = Pick<
  CalibrationStandard,
  'minSuccess' | 'maxSentBackSuccess' | 'maxDiscordance' | 'refuses'
>;

// One noise rule: A/A discordance against its bar, by the rule calibration
// reads it with, on the calibration's own pairs once it read them, else on
// the set's repeats. A calibration that refuses answers for its noise itself.
// A/A pairs and the distinct tasks they sample, when a pooled reading pairs a task more than once (DOP-78).
type CalibratedAa = Counted & { readonly samples?: number };

const noiseWarnings = (
  health: SetHealth,
  standard: NoiseStandard,
  calibrated: CalibratedAa | null,
): readonly SearchWarning[] => {
  if (calibrated && standard.refuses) {
    return [];
  }

  const { noise } = health;
  const aa: CalibratedAa | null =
    calibrated ??
    (noise && { count: noise.discordantTasks, of: noise.pairedTasks });

  if (!aa) {
    return [{ kind: 'noise-unmeasured' }];
  }

  return aa.of > 0 &&
    barReadingOf(
      'discordance',
      { count: aa.count, of: aa.of, samples: aa.samples ?? aa.of },
      standard,
    ) === 'misses'
    ? [
        {
          kind: 'noisy',
          discordantTasks: aa.count,
          pairedTasks: aa.of,
          maxDiscordance: standard.maxDiscordance,
        },
      ]
    : [];
};

const healthWarnings = (health: SetHealth): readonly SearchWarning[] => {
  const { saturation, judge, checks, oracle } = health;

  return [
    ...(saturation?.saturated
      ? [{ kind: 'saturated' as const, rate: saturation.rate }]
      : []),
    ...(judge?.unstable && judge.agreement !== null
      ? [
          {
            kind: 'judge-unstable' as const,
            agreement: judge.agreement,
            compared: judge.compared,
            readAt: judge.readAt.toISOString(),
            newerAt: judge.newer?.at.toISOString() ?? null,
            earlierConfig: judge.earlierConfig,
            measuring: judge.measuring,
            pending: judge.pending,
          },
        ]
      : []),
    ...(checks && checks.flaky.length > 0
      ? [
          {
            kind: 'flaky-checks' as const,
            flaky: checks.flaky.length,
            rechecked: checks.rechecked,
          },
        ]
      : []),
    ...(oracle?.roomToImprove === false && oracle.gain
      ? [
          {
            kind: 'no-headroom' as const,
            gain: oracle.gain.gain,
            low: oracle.gain.low,
            high: oracle.gain.high,
            answered: oracle.answered,
          },
        ]
      : []),
  ];
};

export const searchWarningsOf = (
  health: SetHealth,
  standard: NoiseStandard,
  calibrated: CalibratedAa | null,
): readonly SearchWarning[] => [
  ...noiseWarnings(health, standard, calibrated),
  ...healthWarnings(health),
];
