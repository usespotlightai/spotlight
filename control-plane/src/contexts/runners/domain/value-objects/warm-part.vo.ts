import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';

export interface WarmCheckout {
  readonly path: string;
  readonly setup: string | null;
}

export class WarmPart {
  private constructor(
    readonly lineId: LineId,
    readonly placement: RunnerPlacement,
    readonly checkouts: readonly WarmCheckout[],
    readonly fingerprint: string,
  ) {}

  static of(input: {
    lineId: LineId;
    placement: RunnerPlacement;
    checkouts: readonly WarmCheckout[];
    fingerprint: string;
  }): WarmPart {
    const paths = input.checkouts.map((each) => each.path.trim());

    if (paths.length === 0 || paths.some((each) => each.length === 0)) {
      throw new InconsistentStateError(
        'warm sandbox',
        'needs at least one repository to check out, each with a path',
      );
    }

    if (new Set(paths).size !== paths.length) {
      throw new InconsistentStateError(
        'warm sandbox',
        'checks out two repositories at the same path',
      );
    }

    if (input.fingerprint.trim().length === 0) {
      throw new InconsistentStateError('warm sandbox', 'needs a fingerprint');
    }

    return new WarmPart(
      input.lineId,
      input.placement,
      input.checkouts.map((each) => {
        const setup = each.setup?.trim();
        return {
          path: each.path.trim(),
          setup: !nonEmpty(setup) ? null : setup,
        };
      }),
      input.fingerprint,
    );
  }

  get image(): RunnerImage | null {
    return this.placement.image;
  }

  describeNeeds(): string {
    const needs = [
      ...this.placement.labelGroups.map((group) =>
        group.length === 1
          ? `the label ${group.join('')}`
          : `one of the labels ${group.join(', ')}`,
      ),
      ...(this.image === null ? [] : [`the image ${this.image.value}`]),
    ];

    return needs.length === 0 ? '' : ` that offers ${needs.join(' and ')}`;
  }

  fits(offer: RunnerOffer): boolean {
    return this.placement.matches(offer);
  }

  isFor(lineId: LineId, fingerprint: string): boolean {
    return this.lineId.equals(lineId) && this.fingerprint === fingerprint;
  }
}
