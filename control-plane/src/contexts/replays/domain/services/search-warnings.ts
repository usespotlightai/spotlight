import type { CalibrationShortfall } from '@replays/domain/services/replay-calibration';
import type { SetHealth } from '@replays/domain/services/set-health';
import {
  isNoisyAt,
  neededRepeatsFor,
  suggestedRepeatsFor,
} from '@replays/domain/services/set-noise';

export type SearchWarning =
  | { readonly kind: 'noise-unmeasured' }
  | {
      readonly kind: 'noisy';
      readonly spread: number;
      readonly minGain: number;
      readonly neededRepeats: number;
      readonly suggestedRepeats: number;
    }
  | { readonly kind: 'saturated'; readonly rate: number }
  | {
      readonly kind: 'judge-unstable';
      readonly agreement: number;
      readonly compared: number;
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
      readonly pairedTasks: number;
      readonly minSuccess: number;
      readonly maxDiscordance: number;
    }
  | {
      readonly kind: 'replay-uncalibrated';
      readonly pairedTasks: number;
      readonly minTasks: number;
      readonly tasks: number;
      /** Tasks of the set people accepted as the station’s first run left the work. */
      readonly uncorrectedTasks: number;
      /** A replay already measured the live config on too few tasks; only a new calibration replaces that reading. */
      readonly measured: boolean;
    }
  | {
      readonly kind: 'no-headroom';
      readonly gain: number;
      readonly low: number;
      readonly high: number;
      readonly answered: number;
    };

const noiseWarnings = (
  health: SetHealth,
  minGain: number,
  repeats: number,
): readonly SearchWarning[] => {
  const { noise } = health;

  if (!noise) {
    return [{ kind: 'noise-unmeasured' }];
  }

  return isNoisyAt(noise.spread, minGain, repeats)
    ? [
        {
          kind: 'noisy',
          spread: noise.spread,
          minGain,
          neededRepeats: neededRepeatsFor(noise.spread, minGain),
          suggestedRepeats: suggestedRepeatsFor(noise.spread, minGain),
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
  minGain: number,
  repeats: number,
): readonly SearchWarning[] => [
  ...noiseWarnings(health, minGain, repeats),
  ...healthWarnings(health),
];
