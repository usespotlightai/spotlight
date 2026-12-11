import type { WarmCheckout } from '@runs/domain/value-objects/warm-line.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { repositoryNameKey } from '@shared-kernel/domain/services/repository-names';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';

const setupOf = (checkout: WarmCheckout): string | null => {
  const trimmed = checkout.setup?.trim();
  return !nonEmpty(trimmed) ? null : trimmed;
};

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class WarmFingerprint {
  private readonly kind = 'warm-fingerprint';

  private constructor(readonly value: string) {}

  static of(raw: string): WarmFingerprint {
    return new WarmFingerprint(raw);
  }

  static ofSetup(setup: {
    readonly checkouts: readonly WarmCheckout[];
    readonly placement: RunnerPlacement;
  }): WarmFingerprint {
    const { placement } = setup;

    return new WarmFingerprint(
      JSON.stringify({
        checkouts: setup.checkouts
          .map((each) => ({
            path: each.path,
            setup: setupOf(each),
            repository: repositoryNameKey(each.repository.url),
          }))
          .sort((a, b) => byText(a.path, b.path)),
        labelGroups: placement.labelGroups
          .map((group) => [...group].sort(byText))
          .sort((a, b) => byText(a.join(','), b.join(','))),
        image: placement.image?.value ?? null,
        workingCopies: placement.workingCopies.toParts(),
      }),
    );
  }

  equals(other: WarmFingerprint): boolean {
    return other instanceof WarmFingerprint && this.value === other.value;
  }
}
