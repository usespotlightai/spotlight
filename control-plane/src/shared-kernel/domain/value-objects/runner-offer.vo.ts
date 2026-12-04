import { InvalidRunnerPlacementError } from '@shared-kernel/domain/exceptions/invalid-runner-placement.error';
import { sameOrBothNone } from '@shared-kernel/domain/same-or-both-none';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunningImage } from '@shared-kernel/domain/value-objects/running-image.vo';
import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export class RunnerOffer {
  private readonly kind = 'runner-offer';

  private constructor(
    readonly values: readonly string[],
    readonly running: RunningImage | null,
    readonly keeps: WorkingCopyStoreName | null,
  ) {}

  static none(): RunnerOffer {
    return new RunnerOffer([], null, null);
  }

  static of(raw: readonly string[]): RunnerOffer {
    const values: string[] = [];

    for (const each of raw) {
      const label = each.trim();

      if (!label) {
        throw new InvalidRunnerPlacementError('cannot have an empty label');
      }

      if (!values.includes(label)) {
        values.push(label);
      }
    }

    return new RunnerOffer(values, null, null);
  }

  runningIn(running: RunningImage | null): RunnerOffer {
    return new RunnerOffer(this.values, running, this.keeps);
  }

  keeping(store: WorkingCopyStoreName | null): RunnerOffer {
    return new RunnerOffer(this.values, this.running, store);
  }

  has(label: string): boolean {
    return this.values.includes(label);
  }

  supports(image: RunnerImage | null): boolean {
    return this.running?.supports(image) ?? true;
  }

  equals(other: RunnerOffer): boolean {
    return (
      other instanceof RunnerOffer &&
      this.values.length === other.values.length &&
      this.values.every((each) => other.has(each)) &&
      sameOrBothNone(this.running, other.running) &&
      sameOrBothNone(this.keeps, other.keeps)
    );
  }
}
