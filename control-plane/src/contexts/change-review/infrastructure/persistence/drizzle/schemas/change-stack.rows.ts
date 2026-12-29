import type {
  FileClass,
  LinkKind,
} from '@change-review/domain/services/diff-facts';
import type {
  DiffFileStatus,
  FileModes,
} from '@change-review/domain/value-objects/diff.vo';
import type { CheckStatusView } from '@change-review/domain/value-objects/stack-check.vo';
import type {
  CohortKind,
  LayerRevisionStatus,
} from '@change-review/domain/value-objects/stack-cohort.vo';
import type { StackProblemCode } from '@change-review/domain/value-objects/stack-problem.vo';

interface StoredHunk {
  readonly id: string;
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly patch: string;
  readonly redacted?: true;
}

export interface StoredFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: DiffFileStatus;
  readonly binary: boolean;
  readonly modes?: FileModes;

  readonly hunks: readonly StoredHunk[];
}

/** Git's binary patch of the file at this place in the files. Kept apart from them: it is large, and no page reads it. */
export interface StoredBinaryPatch {
  readonly file: number;
  readonly patch: string;
}

interface StoredNote {
  readonly path: string;
  readonly note: string;
}

interface StoredQuestion {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
  readonly hunks: readonly string[];
}

interface StoredLayer {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly dependsOn: readonly {
    readonly layer: string;
    readonly because: readonly string[];
  }[];
  readonly hunks: readonly { readonly hunk: string }[];
  readonly notes: readonly StoredNote[];
  readonly questions?: readonly StoredQuestion[];
  readonly revision?: {
    readonly status: LayerRevisionStatus;
    readonly previous?: string;
  } | null;
}

export interface StoredRemovedLayer {
  readonly previous: string;
  readonly cohort: string;
  readonly title: string;
}

export interface StoredStackProblem {
  readonly code: StackProblemCode;
  readonly message: string;
}

export interface StoredCohort {
  readonly id: string;
  readonly kind: CohortKind;
  readonly title: string;
  readonly intent: string;
  readonly joinedBecause: string | null;
  readonly layers: readonly StoredLayer[];
}

interface StoredHunkFacts {
  readonly hunk: string;
  readonly path: string;
  readonly fileClass: FileClass;
  readonly incidental: boolean;
  readonly renamed: boolean;
  readonly moved: boolean;
  readonly linkable: boolean;
  readonly defines: readonly string[];
  readonly outside: readonly string[];
}

export interface StoredFacts {
  readonly hunks: readonly StoredHunkFacts[];
  readonly links: readonly {
    readonly kind: LinkKind;
    readonly from: string;
    readonly to: string;
    readonly because: readonly string[];
  }[];
  readonly imports: readonly { readonly from: string; readonly to: string }[];
}

export interface StoredStep {
  readonly step: string;
  readonly passed: boolean;
  readonly output: string;
  readonly durationMs: number;
}

export interface StoredCheckEntry {
  readonly hunk: string;
  readonly layer: string;
}

export interface StoredCheckOutcome {
  readonly status: Exclude<CheckStatusView, 'waiting'>;
  readonly skip: {
    readonly code: string;
    readonly detail: string | null;
    readonly attempts?: number;
  } | null;
  readonly whole: StoredStep | null;
  readonly layers: readonly StoredStep[];
  readonly checkedAt: string;
}
