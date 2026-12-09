import { InvalidReplayCheckError } from '@replays/domain/exceptions/invalid-replay-check.error';
import {
  noiseRegressionsOf,
  type RegressionNoise,
} from '@replays/domain/services/regression-noise';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { RegressionLimit } from '@replays/domain/value-objects/regression-limit';

export class ReplayThreshold {
  private constructor(
    // Null: unwritten, so the station's A/A noise sizes it.
    readonly maxRegressions: number | null,
    readonly ceiling: Money,
    readonly minGain: number,
    // True when the line leaves the replay_check ceiling out: each check's and calibration's is sized from its plan.
    readonly ceilingSized: boolean,
  ) {}

  static of(input: {
    maxRegressions: number | null;
    ceiling: number;
    currency: string;
    minGain: number;
    ceilingSized?: boolean;
  }): ReplayThreshold {
    if (
      input.maxRegressions !== null &&
      (!Number.isInteger(input.maxRegressions) || input.maxRegressions < 0)
    ) {
      throw new InvalidReplayCheckError(
        'allowed regressions must be a whole number from 0',
      );
    }
    if (
      !Number.isFinite(input.minGain) ||
      input.minGain <= 0 ||
      input.minGain > 1
    ) {
      throw new InvalidReplayCheckError(
        'success gain must be above 0 and at most 1',
      );
    }

    return new ReplayThreshold(
      input.maxRegressions,
      Money.ceiling(input.ceiling, input.currency),
      input.minGain,
      input.ceilingSized ?? false,
    );
  }

  get sizedToNoise(): boolean {
    return this.maxRegressions === null;
  }

  // The limit on this many compared tasks: as written, else what this noise allows, else none.
  limitOn(
    tasks: number,
    noise: RegressionNoise | null,
  ): RegressionLimit | null {
    if (this.maxRegressions !== null) {
      return { kind: 'written', max: this.maxRegressions };
    }

    return noise
      ? {
          kind: 'noise',
          max: noiseRegressionsOf(noise, tasks),
          tasks,
          discordance: noise.discordance,
        }
      : null;
  }

  // This threshold under that limit; none lifts it.
  under(limit: RegressionLimit | null): ReplayThreshold {
    return new ReplayThreshold(
      limit?.max ?? null,
      this.ceiling,
      this.minGain,
      this.ceilingSized,
    );
  }

  // The same threshold with the ceiling sized from a plan.
  sizedTo(ceiling: Money): ReplayThreshold {
    return new ReplayThreshold(
      this.maxRegressions,
      ceiling,
      this.minGain,
      this.ceilingSized,
    );
  }

  // Two sized ceilings are alike: each was sized from the plan of the same check.
  equals(other: ReplayThreshold): boolean {
    return (
      this.maxRegressions === other.maxRegressions &&
      (this.ceilingSized && other.ceilingSized
        ? this.ceiling.sameCurrencyAs(other.ceiling)
        : this.ceiling.equals(other.ceiling))
    );
  }

  // A written ceiling below what a check or calibration needs is raised on the line; a sized one already fits.
  raiseTo(needed: Money): CeilingRaise | null {
    return this.ceilingSized
      ? null
      : CeilingRaise.of({
          ceiling: 'replay_check',
          onStation: false,
          written: this.ceiling,
          needed,
        });
  }

  allows(regressions: number): boolean {
    return this.maxRegressions === null || regressions <= this.maxRegressions;
  }
}
