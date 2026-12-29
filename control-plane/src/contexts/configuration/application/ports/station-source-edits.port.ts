import type { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import type { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';

export const STATION_SOURCE_FIELDS = [
  'prompt',
  'harness',
  'model',
  'effort',
  'profile',
  'skills',
  'tools',
  'decisions',
  'memories',
  'description',
] as const;

export type StationSourceField = (typeof STATION_SOURCE_FIELDS)[number];

export type StationSourceBlock = Readonly<Record<string, unknown>>;

interface StationSourceFile {
  readonly path: string;
  readonly content: string;
}

interface StationSourcePath {
  readonly path: string;
  readonly isLink: boolean;
}

export interface StationSourceEditRequest {
  readonly file: StationSourceFile;
  readonly teamId: string;
  readonly teamKey: string;
  readonly lineKey: LineKey;
  readonly stationKey: StationKey;
  readonly seed: StationSourceBlock;
  readonly candidate: StationSourceBlock;
  readonly fields: readonly StationSourceField[];
  readonly configFiles: readonly StationSourceFile[];
  readonly repositoryPaths: readonly StationSourcePath[] | null;
  // The files that earlier edits made for the station, which are merged.
  readonly madeFiles: readonly string[];
}

// A written ceiling of the line's, or of the station's own search block, raised from what the file says to a new amount.
export interface CeilingRaiseRequest {
  readonly file: StationSourceFile;
  readonly teamId: string;
  readonly teamKey: string;
  readonly lineKey: LineKey;
  readonly stationKey: StationKey | null;
  readonly block: 'search' | 'replay_check';
  // The block's ceiling, or the search block's monthly ceiling.
  readonly attribute: 'ceiling' | 'monthlyCeiling';
  // Null when the file leaves it out: the raise writes it in.
  readonly from: number | null;
  readonly to: number;
  readonly configFiles: readonly StationSourceFile[];
  readonly repositoryPaths: readonly StationSourcePath[] | null;
}

export type StationSourceEditFailureCode =
  | 'unparsable'
  | 'block-not-found'
  | 'blocks-ambiguous'
  | 'computed-attribute'
  | 'base-changed'
  | 'file-missing'
  | 'edit-failed';

type StationSourceValue =
  | string
  | number
  | boolean
  | null
  | readonly StationSourceValue[];

interface StationSourceEditFailure {
  readonly code: StationSourceEditFailureCode;
  readonly message: string;
  readonly attribute: string | null;
  readonly expression: string | null;
  readonly wanted: StationSourceValue | null;
}

// A field the edit leaves alone whose value in the file differs from the seed's: the config was applied from elsewhere, or the file changed since.
interface StationSourceDrift {
  readonly field: string;
  readonly values: {
    readonly applied: StationSourceValue;
    readonly inFile: StationSourceValue;
  } | null;
}

// Nothing that Spotlight could tell from the files: whether the line is the team's, which stations a dynamic block of the line adds, or whether Terraform outside the folder reads a file that Spotlight made and now changes.
type StationSourceCaution =
  | 'owner-unknown'
  | 'dynamic-stations'
  | 'made-file-shared';

// The file a prompt or a description was in, which the edit left as it is, and the new one it is in now.
interface StationSourceLeftFile {
  readonly field: string;
  readonly path: string;
  // Null when the field has none now.
  readonly instead: string | null;
}

// A comment in a list that stood at one item and now stands at another, each as the file writes it.
interface StationSourceMovedComment {
  readonly field: string;
  readonly comment: string;
  readonly was: string;
  readonly now: string;
}

export type StationSourceEdited =
  | {
      readonly ok: true;
      readonly files: readonly StationSourceFile[];
      readonly unchecked: readonly string[];
      readonly drifted: readonly StationSourceDrift[];
      readonly cautions: readonly StationSourceCaution[];
      readonly leftFiles: readonly StationSourceLeftFile[];
      readonly movedComments: readonly StationSourceMovedComment[];
    }
  | { readonly ok: false; readonly failure: StationSourceEditFailure };

export const STATION_SOURCE_EDITS = Symbol('STATION_SOURCE_EDITS');

export interface StationSourceEditsPort {
  edited(request: StationSourceEditRequest): Promise<StationSourceEdited>;
  raised(request: CeilingRaiseRequest): Promise<StationSourceEdited>;
}
