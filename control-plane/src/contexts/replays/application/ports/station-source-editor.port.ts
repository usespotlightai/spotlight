import type {
  ConfigFileChange,
  ConfigFileContent,
  ConfigPath,
} from '@replays/application/ports/config-repository.port';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';

export interface StationSourceEdit {
  readonly file: ConfigFileChange;
  readonly teamId: string;
  readonly teamKey: string;
  readonly lineKey: string;
  readonly stationKey: string;
  readonly seed: StationBlock;
  readonly candidate: StationBlock;
  // The files under the folder of the edited one, and every path of the repository, or null when it has too many to list.
  readonly configFiles: readonly ConfigFileContent[];
  readonly repositoryPaths: readonly ConfigPath[] | null;
  // The files that merged pull requests of Spotlight's made for the station.
  readonly madeFiles: readonly string[];
}

// A written ceiling raised where it is written: the station's own search block when stationKey is given, else the line's.
export interface CeilingRaiseEdit {
  readonly file: ConfigFileChange;
  readonly teamId: string;
  readonly teamKey: string;
  readonly lineKey: string;
  readonly stationKey: string | null;
  readonly raise: CeilingRaise;
  // The files under the folder of the edited one, and every path of the repository, or null when it has too many to list.
  readonly configFiles: readonly ConfigFileContent[];
  readonly repositoryPaths: readonly ConfigPath[] | null;
}

type SourceValue = string | number | boolean | null | readonly SourceValue[];

// A station field the edit leaves alone whose value in the repository is not the applied one; values is null for a whole block there in only one of them.
interface DriftedField {
  readonly field: string;
  readonly values: {
    readonly applied: SourceValue;
    readonly inFile: SourceValue;
  } | null;
}

// What Spotlight could not tell from the files: whether the line is the team's, which stations a dynamic block of the line adds, or whether Terraform outside the folder reads a file that Spotlight made and now changes.
export type SourceCaution =
  | 'owner-unknown'
  | 'dynamic-stations'
  | 'made-file-shared';

// The file a prompt or a description was in, which the edit left as it is, and the new one it is in now.
export interface LeftFile {
  readonly field: string;
  readonly path: string;
  // Null when the field has none now.
  readonly instead: string | null;
}

// A comment in a list that stood at one item and now stands at another, each as the file writes it.
export interface MovedComment {
  readonly field: string;
  readonly comment: string;
  readonly was: string;
  readonly now: string;
}

export type StationSourceEdited =
  | {
      readonly ok: true;
      readonly files: readonly ConfigFileChange[];
      readonly unchecked: readonly string[];
      readonly drifted: readonly DriftedField[];
      readonly cautions: readonly SourceCaution[];
      readonly leftFiles: readonly LeftFile[];
      readonly movedComments: readonly MovedComment[];
    }
  | { readonly ok: false; readonly reason: ConfigPullRequestReason };

export const STATION_SOURCE_EDITOR = Symbol('STATION_SOURCE_EDITOR');

export interface StationSourceEditorPort {
  edited(edit: StationSourceEdit): Promise<StationSourceEdited>;
  raised(edit: CeilingRaiseEdit): Promise<StationSourceEdited>;
}
