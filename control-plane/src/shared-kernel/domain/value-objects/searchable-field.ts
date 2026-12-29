// The fields of a station a search may change, unless its settings keep them.
export const SEARCHABLE_FIELDS = [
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

export type SearchableField = (typeof SEARCHABLE_FIELDS)[number];

export const isSearchableField = (raw: string): raw is SearchableField =>
  (SEARCHABLE_FIELDS as readonly string[]).includes(raw);

export const changeableFields = (
  keep: readonly SearchableField[],
): readonly SearchableField[] =>
  SEARCHABLE_FIELDS.filter((each) => !keep.includes(each));

// The changeable fields the station runs with: a new description alone runs as the live config does.
export const changeableRunFields = (
  keep: readonly SearchableField[],
): readonly SearchableField[] =>
  changeableFields(keep).filter((each) => each !== 'description');
