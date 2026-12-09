import { InvalidReplayCheckError } from '@replays/domain/exceptions/invalid-replay-check.error';
import {
  noiseRegressionsOf,
  type RegressionNoise,
} from '@replays/domain/services/regression-noise';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { RegressionLimit } from '@replays/domain/value-objects/regression-limit';

export class ReplayThreshold {
  private constructor(
    // Null: unwritten, so the station's A/A noise sizes it.
    readonly maxRegressions: number | null,
    readonly ceiling: Money,
    readonly minGain: number,
  ) {}

  static of(input: {
    maxRegressions: number | null;
    ceiling: number;
    currency: string;
    minGain: number;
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
    return new ReplayThreshold(limit?.max ?? null, this.ceiling, this.minGain);
  }

  equals(other: ReplayThreshold): boolean {
    return (
      this.maxRegressions === other.maxRegressions &&
      this.ceiling.equals(other.ceiling)
    );
  }

  allows(regressions: number): boolean {
    return this.maxRegressions === null || regressions <= this.maxRegressions;
  }
}
