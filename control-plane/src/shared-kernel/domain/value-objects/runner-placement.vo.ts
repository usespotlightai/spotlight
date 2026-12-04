import { distinct } from '@shared-kernel/domain/distinct';
import { InvalidRunnerPlacementError } from '@shared-kernel/domain/exceptions/invalid-runner-placement.error';
import { sameOrBothNone } from '@shared-kernel/domain/same-or-both-none';
import {
  isSlug,
  slugAdvice,
} from '@shared-kernel/domain/value-objects/identifier-shapes';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';

type LabelGroup = readonly string[];

const sameLabelGroup = (a: LabelGroup, b: LabelGroup): boolean =>
  a.length === b.length && a.every((each) => b.includes(each));

export class RunnerPlacement {
  private constructor(
    readonly labelGroups: readonly LabelGroup[],
    readonly image: RunnerImage | null,
    readonly workingCopies: WorkingCopyRequirement,
  ) {}

  static anywhere(): RunnerPlacement {
    return new RunnerPlacement([], null, WorkingCopyRequirement.any());
  }

  static of(raw: readonly string[]): RunnerPlacement {
    const labels: string[] = [];

    for (const each of raw) {
      const trimmed = each.trim();

      if (!isSlug(trimmed)) {
        throw new InvalidRunnerPlacementError(
          `must each name a pool or trust label. ${slugAdvice('vpc-internal')}`,
        );
      }

      if (labels.includes(trimmed)) {
        throw new InvalidRunnerPlacementError(`must name ${trimmed} only once`);
      }

      labels.push(trimmed);
    }

    return new RunnerPlacement(
      labels.length > 0 ? [labels] : [],
      null,
      WorkingCopyRequirement.any(),
    );
  }

  static ofLabelGroups(
    raw: readonly LabelGroup[],
    image: RunnerImage | null = null,
  ): RunnerPlacement {
    return RunnerPlacement.every(
      raw.map((each) => RunnerPlacement.of(each)),
    ).in(image);
  }

  static forLine(placement: RunnerPlacement | null): RunnerPlacement {
    const line = placement ?? RunnerPlacement.anywhere();

    return line.workingCopies.isAny
      ? line.keeping(WorkingCopyRequirement.spotlight())
      : line;
  }

  static forStation(
    station: RunnerPlacement | null,
    line: RunnerPlacement,
    image: RunnerImage | null,
  ): RunnerPlacement {
    return (station?.or(line) ?? line).in(image).keeping(line.workingCopies);
  }

  static every(placements: readonly RunnerPlacement[]): RunnerPlacement {
    const labelGroups: LabelGroup[] = [];

    for (const group of placements.flatMap((each) => each.labelGroups)) {
      if (!labelGroups.some((existing) => sameLabelGroup(existing, group))) {
        labelGroups.push(group);
      }
    }

    const images = distinct(
      placements.flatMap((each) => (each.image ? [each.image] : [])),
    );

    if (images.length > 1) {
      throw new InvalidRunnerPlacementError(
        `must run in one image, not ${images.map((each) => each.value).join(' and ')}`,
      );
    }

    const workingCopies = WorkingCopyRequirement.agreed(
      placements.map((each) => each.workingCopies),
    );

    if (!workingCopies) {
      throw new InvalidRunnerPlacementError(
        `must keep its working copies in one place, not ${placements.map((each) => each.workingCopies.describe()).join(' and ')}`,
      );
    }

    return new RunnerPlacement(labelGroups, images[0] ?? null, workingCopies);
  }

  in(image: RunnerImage | null): RunnerPlacement {
    return new RunnerPlacement(this.labelGroups, image, this.workingCopies);
  }

  keeping(workingCopies: WorkingCopyRequirement): RunnerPlacement {
    return new RunnerPlacement(this.labelGroups, this.image, workingCopies);
  }

  get isAnywhere(): boolean {
    return (
      this.labelGroups.length === 0 &&
      this.image === null &&
      this.workingCopies.isAny
    );
  }

  get requiredLabels(): readonly string[] {
    return this.labelGroups.flat();
  }

  or(fallback: RunnerPlacement): RunnerPlacement {
    return this.isAnywhere ? fallback : this;
  }

  matches(offer: RunnerOffer): boolean {
    return (
      this.labelGroups.every((group) =>
        group.some((each) => offer.has(each)),
      ) &&
      offer.supports(this.image) &&
      this.workingCopies.isMetBy(offer.keeps)
    );
  }

  equals(other: RunnerPlacement): boolean {
    return (
      this.labelGroups.length === other.labelGroups.length &&
      this.labelGroups.every((group) =>
        other.labelGroups.some((each) => sameLabelGroup(each, group)),
      ) &&
      sameOrBothNone(this.image, other.image) &&
      this.workingCopies.equals(other.workingCopies)
    );
  }
}
