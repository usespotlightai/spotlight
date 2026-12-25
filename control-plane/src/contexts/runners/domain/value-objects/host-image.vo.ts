import { InvalidHostReportError } from '@runners/domain/exceptions/invalid-host-report.error';
import { InstalledHarness } from '@runners/domain/value-objects/installed-harness.vo';
import { startOf } from '@shared-kernel/domain/cut';
import { InvalidRunnerImageError } from '@shared-kernel/domain/exceptions/invalid-runner-image.error';
import { sameOrBothNone } from '@shared-kernel/domain/same-or-both-none';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunningImage } from '@shared-kernel/domain/value-objects/running-image.vo';

const clipped = (raw: string | undefined, max: number): string | null => {
  const trimmed = raw?.trim() ?? '';

  return trimmed ? startOf(trimmed, max) : null;
};

const imageAt = (field: string, raw: string): RunnerImage => {
  try {
    return RunnerImage.of(raw);
  } catch (error) {
    if (error instanceof InvalidRunnerImageError) {
      throw new InvalidHostReportError(field, error.because);
    }
    throw error;
  }
};

export interface ReportedImage {
  readonly image: string;
  readonly digest?: string;
  readonly isDefault: boolean;
  readonly release?: string;
  readonly harnesses: readonly {
    readonly id: string;
    readonly models: readonly string[];
    readonly version?: string;
  }[];
  readonly unavailableReason?: string;
}

export class HostImage {
  private constructor(
    readonly image: RunnerImage,
    readonly digest: RunnerImage | null,
    readonly isDefault: boolean,
    readonly release: string | null,
    readonly harnesses: readonly InstalledHarness[],
    readonly unavailableReason: string | null,
  ) {}

  static reported(input: ReportedImage): HostImage {
    const digest =
      input.digest !== undefined && input.digest.trim() !== ''
        ? imageAt('images.digest', input.digest)
        : null;

    if (digest && !digest.isPinned) {
      throw new InvalidHostReportError(
        'images.digest',
        'must name the image by its sha256 digest',
      );
    }

    return new HostImage(
      imageAt('images', input.image),
      digest,
      input.isDefault,
      clipped(input.release, 64),
      input.harnesses.map((each) =>
        InstalledHarness.reported(each.id, each.models, each.version),
      ),
      clipped(input.unavailableReason, 500),
    );
  }

  get isSupported(): boolean {
    return this.unavailableReason === null;
  }

  get supportsAHarness(): boolean {
    return this.isSupported && this.harnesses.length > 0;
  }

  get harnessIds(): readonly HarnessId[] {
    return this.harnesses.map((each) => each.id);
  }

  updatedSince(madeFrom: RunnerImage): boolean {
    return (
      this.isSupported &&
      this.digest !== null &&
      madeFrom.isPinned &&
      this.digest.repository === madeFrom.repository &&
      !this.digest.equals(madeFrom)
    );
  }

  get running(): RunningImage {
    return RunningImage.of(this.image, this.isDefault);
  }

  equals(other: HostImage): boolean {
    return (
      this.image.equals(other.image) &&
      sameOrBothNone(this.digest, other.digest) &&
      this.isDefault === other.isDefault &&
      this.release === other.release &&
      this.unavailableReason === other.unavailableReason &&
      this.harnesses.length === other.harnesses.length &&
      this.harnesses.every((each, at) => {
        return each.equals(other.harnesses[at]);
      })
    );
  }
}
