import {
  DISCORDANCE_FLOOR,
  type SideRepeats,
} from '@replays/domain/services/catastrophe-bound';
import { clearlyWorse } from '@replays/domain/services/replay-results';

// One-sided: A/A noise flags more tasks than the allowance one time in twenty.
const ALPHA = 0.05;

// The A/A noise a comparison of the live config with itself would show: its discordance, read as each task's 2q(1 − q), and the repeats a side.
export interface RegressionNoise {
  readonly discordance: number;
  readonly repeats: SideRepeats;
}

const choose = (n: number, k: number): number => {
  let ways = 1;

  for (let at = 1; at <= k; at += 1) {
    ways = (ways * (n - k + at)) / at;
  }

  return ways;
};

const binomialOf = (n: number, k: number, rate: number): number =>
  choose(n, k) * rate ** k * (1 - rate) ** (n - k);

// Success rates a flaky task may have: a task's two replays disagree at 2q(1 − q).
const RATES = Array.from({ length: 99 }, (_, at) => (at + 1) / 100);

// The chance a candidate that is the live config again is flagged as regressed on one task, at most: over every mix of tasks at two success rates (one may never disagree) whose discordance is at most the station's.
export const noiseFlagRateOf = (noise: RegressionNoise): number => {
  const discordance = Math.max(noise.discordance, DISCORDANCE_FLOOR);
  const ours = Math.max(1, noise.repeats.candidate);
  const theirs = Math.max(1, noise.repeats.seed);
  const flagged: (readonly [number, number])[] = [];

  for (let won = 0; won <= ours; won += 1) {
    for (let baseline = 0; baseline <= theirs; baseline += 1) {
      if (
        clearlyWorse(
          { successes: won, trials: ours },
          { successes: baseline, trials: theirs },
        )
      ) {
        flagged.push([won, baseline]);
      }
    }
  }

  // Each rate's discordance and flag chance; a task that never disagrees is never flagged.
  const rates: readonly (readonly [number, number])[] = [
    [0, 0],
    ...RATES.map(
      (rate) =>
        [
          2 * rate * (1 - rate),
          flagged.reduce(
            (sum, [won, baseline]) =>
              sum +
              binomialOf(ours, won, rate) * binomialOf(theirs, baseline, rate),
            0,
          ),
        ] as const,
    ),
  ];
  let most = 0;

  for (const [quiet, quietFlags] of rates) {
    if (quiet > discordance) {
      continue;
    }

    most = Math.max(most, quietFlags);

    for (const [loud, loudFlags] of rates) {
      if (loud > discordance) {
        const share = (discordance - quiet) / (loud - quiet);

        most = Math.max(most, quietFlags + share * (loudFlags - quietFlags));
      }
    }
  }

  return most;
};

// The most of `tasks` compared tasks A/A noise flags as regressed, at a one-sided 95% bound.
export const noiseRegressionsOf = (
  noise: RegressionNoise,
  tasks: number,
): number => {
  const rate = noiseFlagRateOf(noise);
  let allowed = 0;
  let below = binomialOf(tasks, 0, rate);

  while (allowed < tasks && 1 - below > ALPHA) {
    allowed += 1;
    below += binomialOf(tasks, allowed, rate);
  }

  return allowed;
};
