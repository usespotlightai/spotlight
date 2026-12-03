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
