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

export type StoredProposalMark =
  | {
      readonly run: string;
      readonly position: number;
      readonly state: 'pending' | 'failed';
    }
  | {
      readonly run: string;
      readonly position: number;
      readonly state: 'marked';
      readonly results: readonly boolean[];
      readonly inapplicable: readonly number[];
    };

export interface StoredCalibrationFigures {
  readonly runs: number;
  readonly succeeded: number;
  readonly pairedTasks: number;
  readonly discordantTasks: number;
  readonly uncorrectedTasks: number;
  readonly sentBackRuns: number;
  readonly sentBackSucceeded: number;
  readonly sentBackTasks: number;
  readonly missedClaims: readonly {
    readonly claim: string;
    readonly failed: number;
    readonly mustHold?: boolean;
  }[];
}

export interface StoredClaimEffect {
  readonly claim: string;
  readonly change: 'add' | 'harden' | 'remove';
  readonly after: StoredCalibrationFigures;
  readonly taken: boolean;
}
