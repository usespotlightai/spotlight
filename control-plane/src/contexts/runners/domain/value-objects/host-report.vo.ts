import { InvalidHostReportError } from '@runners/domain/exceptions/invalid-host-report.error';
import {
  HostImage,
  type ReportedImage,
} from '@runners/domain/value-objects/host-image.vo';
import { HostRelease } from '@runners/domain/value-objects/host-release.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

const MAX_RUNNING = 1_000;
const MAX_IMAGES = 500;

const bounded = (field: string, raw: string, max: number): string => {
  const trimmed = raw.trim();

  if (!trimmed || trimmed.length > max) {
    throw new InvalidHostReportError(field, `must be 1 to ${max} characters`);
  }

  return trimmed;
};

// The default image of a host, which work that names no image runs: ready to start, with the harnesses it has; one the host can't start; missing, when it can start other images but has no default; or unknown, when it reports no default and no image it can start. A host looks at its default image first after it starts, so an unknown one may still be on its way.
export type DefaultImage =
  | { readonly state: 'ready'; readonly harnesses: readonly HarnessId[] }
  | { readonly state: 'unstartable'; readonly image: RunnerImage }
  | { readonly state: 'missing' }
  | { readonly state: 'unknown' };

export class HostReport {
  private constructor(
    readonly name: string,
    readonly release: HostRelease,
    readonly containerRuntime: string,
    readonly capacity: number,
    readonly running: readonly RunnerId[],
    readonly images: readonly HostImage[],
  ) {}

  static of(input: {
    name: string;
    release: string;
    containerRuntime: string;
    capacity: number;
    running: readonly string[];
    images: readonly ReportedImage[];
  }): HostReport {
    if (
      !Number.isInteger(input.capacity) ||
      input.capacity < 1 ||
      input.capacity > MAX_RUNNING
    ) {
      throw new InvalidHostReportError(
        'capacity',
        `must be a whole number from 1 to ${MAX_RUNNING}`,
      );
    }

    if (new Set(input.running).size > input.capacity) {
      throw new InvalidHostReportError(
        'running',
        'names more runners than its capacity',
      );
    }

    if (input.images.length > MAX_IMAGES) {
      throw new InvalidHostReportError(
        'images',
        `names more than ${MAX_IMAGES} images`,
      );
    }

    const images = input.images.map((each) => HostImage.reported(each));

    if (images.filter((each) => each.isDefault).length > 1) {
      throw new InvalidHostReportError(
        'images',
        'names more than one default image',
      );
    }

    if (
      images.some((each, at) =>
        images.slice(0, at).some((earlier) => earlier.image.equals(each.image)),
      )
    ) {
      throw new InvalidHostReportError('images', 'names an image twice');
    }

    return new HostReport(
      bounded('name', input.name, 120),
      HostRelease.of(input.release),
      bounded('containerRuntime', input.containerRuntime, 200),
      input.capacity,
      [...new Set(input.running)].map((id) => RunnerId.of(id)),
      images,
    );
  }

  get supportsAHarness(): boolean {
    return this.images.some((each) => each.supportsAHarness);
  }

  get defaultImage(): DefaultImage {
    const reported = this.images.find((each) => each.isDefault);

    if (reported) {
      return reported.isSupported
        ? { state: 'ready', harnesses: reported.harnessIds }
        : { state: 'unstartable', image: reported.image };
    }

    return this.images.some((each) => each.isSupported)
      ? { state: 'missing' }
      : { state: 'unknown' };
  }

  hasOtherDefaultThan(image: RunnerImage): boolean {
    return this.images.some(
      (each) => each.isDefault && each.isSupported && !each.image.equals(image),
    );
  }

  supportedImage(image: RunnerImage): HostImage | null {
    return (
      this.images.find(
        (each) => each.isSupported && each.image.equals(image),
      ) ?? null
    );
  }
}
