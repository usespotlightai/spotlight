import type { SentBackMeasure } from '@replays/domain/value-objects/sent-back-measure';
export interface StoredThemeRef {
  readonly key: string;
  readonly summary: string;
  readonly corrections: number;
  readonly tasks: number;
}

export interface StoredAddedClaim {
  readonly claim: string;
  readonly themes: readonly StoredThemeRef[];
  /** Absent on claims proposed before claims could be must-hold. */
  readonly mustHold?: boolean;
}

export interface StoredHardenedClaim {
  readonly claim: string;
  readonly themes: readonly StoredThemeRef[];
}

export interface StoredRemovedClaim {
  readonly claim: string;
  readonly failed: number;
}

export interface StoredKeptClaim {
  readonly claim: string;
  readonly failed: number;
  readonly theme: StoredThemeRef;
  readonly since: string;
  readonly olderRuns: number;
  readonly runs: number;
}

export interface StoredTightenedClaim {
  readonly claim: string;
  readonly rewrite: string;
  readonly flipped: number;
}

export interface StoredLoosenedClaim {
  readonly claim: string;
  readonly rewrite: string;
  readonly failed: number;
  readonly reasons: readonly string[];
}

export type StoredProposalMark = {
  readonly run: string;
  readonly position: number;
  /** The second mark of a run is 1; absent on the first, and on marks made before runs were marked twice. */
  readonly mark?: 1;
} & (
  | { readonly state: 'pending' | 'failed' }
  | {
      readonly state: 'marked';
      readonly results: readonly boolean[];
      readonly inapplicable: readonly number[];
    }
);

export interface StoredSelfAgreement {
  readonly before: { readonly compared: number; readonly agreed: number };
  readonly after: { readonly compared: number; readonly agreed: number };
  readonly flips: { readonly before: number; readonly after: number };
}

export interface StoredCalibrationFigures {
  readonly runs: number;
  readonly succeeded: number;
  readonly pairedTasks: number;
  readonly discordantTasks: number;
  // Absent on figures stored before DOP-78, which paired each task once.
  readonly distinctPairedTasks?: number;
  readonly uncorrectedTasks: number;
  readonly sentBackRuns: number;
  readonly sentBackSucceeded: number;
  readonly sentBackTasks: number;
  // Absent on figures stored before R11-P3-18, which read the sent-back side on replays.
  readonly sentBackMeasure?: SentBackMeasure;
  readonly missedClaims: readonly {
    readonly claim: string;
    readonly failed: number;
    readonly mustHold?: boolean;
  }[];
  // Absent on figures stored before Spotlight counted reference misses.
  readonly referenceMisses?: number;
  // Absent on figures stored before R11-P3-14 counted runs that never reached the agent.
  readonly unreachedRuns?: number;
  // Absent on figures stored before R11-P3-47 left out runs sent back only for a conflict with their base.
  readonly conflictOnlyRuns?: number;
  // Absent on figures stored before R11-P3-49 left out runs that came back with nothing faulting their own change.
  readonly unattributedRuns?: number;
}

export interface StoredClaimEffect {
  readonly claim: string;
  readonly change: 'add' | 'harden' | 'remove' | 'tighten' | 'loosen';
  readonly after: StoredCalibrationFigures;
  readonly taken: boolean;
  /** Absent where the change was not marked twice. */
  readonly agreement?: StoredSelfAgreement;
}
