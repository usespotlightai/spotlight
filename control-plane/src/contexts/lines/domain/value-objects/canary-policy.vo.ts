import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
import { InvalidSearchIntervalError } from '@lines/domain/exceptions/invalid-search-interval.error';
import { SearchInterval } from '@lines/domain/value-objects/search-interval.vo';

// The passes and share range a canary takes. Replays owns them and publishes them through the canary terms port.
export interface CanaryTerms {
  readonly passes: readonly string[];
  readonly share: { readonly least: number; readonly most: number };
}

// A share of a station's live tasks: above 0 and below 1.
export const isTaskShare = (share: number): boolean =>
  Number.isFinite(share) && share > 0 && share < 1;

const MOST_MARGIN = 0.25;

export interface CanarySettings {
  readonly enabled: boolean;
  readonly share: number;
  readonly window: string;
  readonly margin: number;
  // The widest margin a canary aimed at a pattern may bound its quality guards to; Spotlight sizes it to the station's volume.
  readonly harmMargin: number;
  readonly onPass: string;
}

const BY_DEFAULT: CanarySettings = {
  enabled: true,
  share: 0.3,
  window: '14d',
  margin: 0.05,
  harmMargin: 0.1,
  onPass: 'suggest',
};

const invalid = (field: string, reason: string) =>
  new InvalidMaintenancePolicyError('canary', `${field} ${reason}`);

const windowOf = (raw: string): SearchInterval => {
  try {
    return SearchInterval.of(raw);
  } catch (error) {
    if (error instanceof InvalidSearchIntervalError) {
      throw invalid('window', error.because);
    }
    throw error;
  }
};

// How a line tries an approved station config on a share of its live tasks before the config merges.
export class CanaryPolicy {
  private constructor(
    readonly enabled: boolean,
    readonly share: number,
    readonly window: SearchInterval,
    readonly margin: number,
    readonly harmMargin: number,
    readonly onPass: string,
  ) {}

  static readonly DEFAULT = CanaryPolicy.withDefaults({});

  static withDefaults(written: Partial<CanarySettings>): CanaryPolicy {
    return CanaryPolicy.of({
      enabled: written.enabled ?? BY_DEFAULT.enabled,
      share: written.share ?? BY_DEFAULT.share,
      window: written.window ?? BY_DEFAULT.window,
      margin: written.margin ?? BY_DEFAULT.margin,
      harmMargin:
        written.harmMargin ??
        Math.max(BY_DEFAULT.harmMargin, written.margin ?? BY_DEFAULT.margin),
      onPass: written.onPass ?? BY_DEFAULT.onPass,
    });
  }

  static of(input: CanarySettings): CanaryPolicy {
    if (!isTaskShare(input.share)) {
      throw invalid('share', 'must be above 0 and below 1');
    }
    if (
      !Number.isFinite(input.margin) ||
      input.margin <= 0 ||
      input.margin > MOST_MARGIN
    ) {
      throw invalid('margin', `must be above 0 and at most ${MOST_MARGIN}`);
    }
    if (
      !Number.isFinite(input.harmMargin) ||
      input.harmMargin < input.margin ||
      input.harmMargin > MOST_MARGIN
    ) {
      throw invalid(
        'harmMargin',
        `must be at least the margin and at most ${MOST_MARGIN}`,
      );
    }

    return new CanaryPolicy(
      input.enabled,
      input.share,
      windowOf(input.window),
      input.margin,
      input.harmMargin,
      input.onPass,
    );
  }

  // The policy, once its share and pass fit the terms replays publishes for a canary.
  checkedUnder(terms: CanaryTerms): CanaryPolicy {
    if (this.share < terms.share.least || this.share > terms.share.most) {
      throw invalid(
        'share',
        `must be from ${terms.share.least} to ${terms.share.most}`,
      );
    }
    if (!terms.passes.includes(this.onPass)) {
      throw invalid('onPass', `must be one of ${terms.passes.join(', ')}`);
    }

    return this;
  }

  // The defaults, written as the defaults are: a window of 336h lasts as long as 14d, and is still another text.
  get readsAsDefault(): boolean {
    return (
      this.equals(CanaryPolicy.DEFAULT) &&
      this.window.text === CanaryPolicy.DEFAULT.window.text
    );
  }

  toPrimitives(): CanarySettings {
    return {
      enabled: this.enabled,
      share: this.share,
      window: this.window.text,
      margin: this.margin,
      harmMargin: this.harmMargin,
      onPass: this.onPass,
    };
  }

  equals(other: CanaryPolicy): boolean {
    return (
      this.enabled === other.enabled &&
      this.share === other.share &&
      this.window.equals(other.window) &&
      this.margin === other.margin &&
      this.harmMargin === other.harmMargin &&
      this.onPass === other.onPass
    );
  }
}
