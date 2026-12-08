import type { PairedSuccess } from '@replays/domain/services/gain-estimate';
import type {
  CatastropheBound,
  CatastropheVerdict,
  ControlSizing,
} from '@replays/domain/value-objects/candidate-proof';

const MIN_CONTROL_TASKS = 5;

// A measured A/A discordance of 0 over a few tasks is luck, not a station without noise.
const DISCORDANCE_FLOOR = 0.05;

// z for 80% power: an identical candidate should pass the bound four times in five.
const Z_POWER = 0.8416;

const MAX_CONTROL_TASKS = 1000;

// One-sided 95% Student t quantiles by degrees of freedom; between rows the smaller df, which is wider.
const T95: readonly (readonly [number, number])[] = [
  [1, 6.314],
  [2, 2.92],
  [3, 2.353],
  [4, 2.132],
  [5, 2.015],
  [6, 1.943],
  [7, 1.895],
  [8, 1.86],
  [9, 1.833],
  [10, 1.812],
  [11, 1.796],
  [12, 1.782],
  [13, 1.771],
  [14, 1.761],
  [15, 1.753],
  [16, 1.746],
  [17, 1.74],
  [18, 1.734],
  [19, 1.729],
  [20, 1.725],
  [21, 1.721],
  [22, 1.717],
  [23, 1.714],
  [24, 1.711],
  [25, 1.708],
  [26, 1.706],
  [27, 1.703],
  [28, 1.701],
  [29, 1.699],
  [30, 1.697],
  [40, 1.684],
  [60, 1.671],
  [120, 1.658],
];

const Z95 = 1.645;

export const t95Of = (df: number): number => {
  if (df < 1) {
    return Number.POSITIVE_INFINITY;
  }

  const row = [...T95].reverse().find(([at]) => at <= df);

  return df > 120 ? Z95 : (row?.[1] ?? Number.POSITIVE_INFINITY);
};

export interface SideRepeats {
  readonly candidate: number;
  readonly seed: number;
}

// Each side's task success is the mean of its repeats; a discordance d is a task's 2p(1 − p), so each side adds d / 2 over its repeats.
const nullVarianceOf = (discordance: number, repeats: SideRepeats): number =>
  (Math.max(discordance, DISCORDANCE_FLOOR) / 2) *
  (1 / Math.max(1, repeats.candidate) + 1 / Math.max(1, repeats.seed));

// The fewest control tasks that bound a loss of this variance under the margin with 80% power.
const neededFor = (variance: number, margin: number): number => {
  let needed = MIN_CONTROL_TASKS;

  while (
    needed < MAX_CONTROL_TASKS &&
    (t95Of(needed - 1) + Z_POWER) * Math.sqrt(variance / needed) >= margin
  ) {
    needed += 1;
  }

  return needed;
};

export const controlSizingOf = (
  discordance: number,
  margin: number,
  repeats: SideRepeats,
): ControlSizing => {
  const variance = nullVarianceOf(discordance, repeats);

  return {
    margin,
    discordance,
    nullVariance: variance,
    needed: neededFor(variance, margin),
  };
};

const meanOf = (values: readonly number[]): number =>
  values.reduce((sum, each) => sum + each, 0) / values.length;

// The variance a bound reads the losses with: their own spread, never less than the A/A noise.
const varianceOf = (
  losses: readonly number[],
  nullVariance: number,
): number => {
  const mean = meanOf(losses);
  const spread =
    losses.reduce((sum, each) => sum + (each - mean) ** 2, 0) /
    (losses.length - 1);

  return Math.max(spread, nullVariance);
};

const boundOf = (losses: readonly number[], variance: number): number =>
  meanOf(losses) +
  t95Of(losses.length - 1) * Math.sqrt(variance / losses.length);

// Gate (b): it breaks nothing badly when the upper bound on its loss is below the margin, on enough control tasks to tell.
// It broke the station when the loss itself reaches the margin, or when the bound does on as many tasks as that spread of losses needs.
// A bound over the margin on fewer tasks than its spread needs proves nothing either way (R10-26).
export const catastropheBoundOf = (
  pairs: readonly PairedSuccess[],
  sizing: ControlSizing,
): CatastropheBound => {
  const losses = pairs.map((each) => each.baseline - each.candidate);
  const loss = losses.length > 0 ? meanOf(losses) : null;
  const variance =
    losses.length < 2 ? null : varianceOf(losses, sizing.nullVariance);
  const bound = variance === null ? null : boundOf(losses, variance);
  const verdictOf = (): CatastropheVerdict => {
    if (loss !== null && loss >= sizing.margin) {
      return 'broken';
    }
    if (losses.length < sizing.needed || bound === null || variance === null) {
      return 'underpowered';
    }
    if (bound < sizing.margin) {
      return 'held';
    }

    return losses.length < neededFor(variance, sizing.margin)
      ? 'underpowered'
      : 'broken';
  };

  return { ...sizing, tasks: losses.length, loss, bound, verdict: verdictOf() };
};

// Underpowered on as many tasks as the A/A noise needs: the losses spread too widely for them (R10-26).
export const isSpreadOut = (bound: CatastropheBound): boolean =>
  bound.verdict === 'underpowered' && bound.tasks >= bound.needed;
