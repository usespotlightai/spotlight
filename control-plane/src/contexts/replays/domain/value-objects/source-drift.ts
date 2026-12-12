// A drift check reads every file of the config's folder, one GitHub call each. A folder with more holds more than config (a repository root, say), so the check is left unknown rather than read whole.
export const SOURCE_DRIFT_READS = 200;

// Whether a change picked at the station could be written onto its file in the line's declared source as the search tested it: the file there says what the live config says, differs in some fields, or cannot take an edit at all.
export type SourceDrift =
  | { readonly kind: 'matches' | 'unknown' }
  | {
      readonly kind: 'drifted';
      readonly repository: string;
      readonly path: string;
      readonly fields: readonly string[];
    }
  | {
      readonly kind: 'unwritable';
      readonly repository: string;
      readonly path: string;
      readonly reason: string;
    };
