import type { CanaryPass } from '@replays/domain/value-objects/canary-state';

/**
 * How a change proposed for a canary goes on once its pull request opens, fixed when it opens. Days is how long a canary needs at the station's volume, null past a year.
 * - canary: one starts, decidable within the line's window;
 * - unused-removal: it only removes skills no run used and no canary could decide in the window, so gate (b) and the hiding checks stand in for one, and the line's onPass says whether Spotlight merges it or suggests the merge;
 * - person: no canary runs, as the line runs none, none could decide in the window, or the pull request holds another commit than Spotlight's, so a person judges it.
 */
export type CanaryRoute =
  | { readonly kind: 'canary'; readonly days: number }
  | {
      readonly kind: 'unused-removal';
      readonly days: number | null;
      readonly onPass: CanaryPass;
    }
  | {
      readonly kind: 'person';
      readonly because: 'canary-off' | 'undecidable' | 'other-commit';
      readonly days: number | null;
    };
