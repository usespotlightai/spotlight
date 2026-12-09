import { InvalidReplayCheckError } from '@replays/domain/exceptions/invalid-replay-check.error';
import {
  noiseRegressionsOf,
  type RegressionNoise,
} from '@replays/domain/services/regression-noise';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import {
  type RegressionLimit,
  withinLimit,
} from '@replays/domain/value-objects/regression-limit';

// What a threshold holds regressions to: a limit, none, or a limit the line leaves unwritten that the station's noise has not sized yet.
type Regressions = RegressionLimit | 'none' | 'unsized';

export class ReplayThreshold {
  private constructor(
    private readonly regressions: Regressions,
    readonly ceiling: Money,
    readonly minGain: number,
    // True when the line leaves the replay_check ceiling out: each check's and calibration's is sized from its plan.
    readonly ceilingSized: boolean,
  ) {}

  static of(input: {
    // Null: unwritten, so the station's A/A noise sizes it.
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
      input.maxRegressions === null
        ? 'unsized'
        : { kind: 'written', max: input.maxRegressions },
      Money.ceiling(input.ceiling, input.currency),
      input.minGain,
      input.ceilingSized ?? false,
    );
  }

  // The same threshold with the ceiling sized from a plan.
  sizedTo(ceiling: Money): ReplayThreshold {
    return new ReplayThreshold(
      this.regressions,
      ceiling,
      this.minGain,
      this.ceilingSized,
    );
  }

  // The line leaves the limit unwritten and no comparison has sized it yet.
  get needsSizing(): boolean {
    return this.regressions === 'unsized';
  }

  // This threshold on this many compared tasks: a written or sized limit stays; an unwritten one is what this noise allows, or none without a reading.
  sizedOn(tasks: number, noise: RegressionNoise | null): ReplayThreshold {
    if (this.regressions !== 'unsized') {
      return this;
    }

    return new ReplayThreshold(
      noise
        ? {
            kind: 'noise',
            max: noiseRegressionsOf(noise, tasks),
            tasks,
            discordance: noise.discordance,
          }
        : 'none',
      this.ceiling,
      this.minGain,
      this.ceilingSized,
    );
  }

  // The limit it holds regressions to, or null for none.
  get limit(): RegressionLimit | null {
    return this.regressions === 'none' ? null : this.sized(this.regressions);
  }

  // The most regressions it allows, or null while there is no number: none applies, or it still needs sizing.
  get maxRegressions(): number | null {
    return typeof this.regressions === 'string' ? null : this.regressions.max;
  }

  // Two sized ceilings are alike: each was sized from the plan of the same check.
  equals(other: ReplayThreshold): boolean {
    return (
      this.needsSizing === other.needsSizing &&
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
    return withinLimit(this.limit, regressions);
  }

  private sized(regressions: RegressionLimit | 'unsized'): RegressionLimit {
    if (regressions === 'unsized') {
      throw new InvalidReplayCheckError(
        'an unwritten regression limit must be sized to the noise first',
      );
    }

    return regressions;
  }
}
