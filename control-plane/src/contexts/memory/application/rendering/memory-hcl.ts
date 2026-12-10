const MODULE_FOLDER = 'memory';

export interface HclPlace {
  readonly teamKey: string;
  readonly line: string | null;
  readonly station: string | null;
}

/** Where a Terraform module keeps a memory file: memory/<team>/<line>/<station>/<name>.md. */
const moduleFileOf = (place: HclPlace, name: string): string =>
  [MODULE_FOLDER, place.teamKey, place.line, place.station, `${name}.md`]
    .filter((each) => each !== null)
    .join('/');

const resourceNameOf = (place: HclPlace): string =>
  [place.teamKey, place.line ?? 'team', place.station]
    .filter((each) => each !== null)
    .join('_')
    .replaceAll('-', '_');

const fileEntry = (place: HclPlace, name: string): string =>
  `${name} = file("\${path.module}/${moduleFileOf(place, name)}")`;

/**
 * What to add to a team's Terraform for a memory: one entry in the files of its memory set when the set exists,
 * otherwise the whole memory set.
 */
export const memoryHcl = (
  place: HclPlace,
  name: string,
  setExists: boolean,
): string => {
  if (setExists) {
    return fileEntry(place, name);
  }

  return [
    `resource "spotlight_memories" "${resourceNameOf(place)}" {`,
    `  team_id = spotlight_team.${place.teamKey.replaceAll('-', '_')}.id`,
    ...(place.line === null ? [] : [`  line    = "${place.line}"`]),
    ...(place.station === null ? [] : [`  station = "${place.station}"`]),
    '  files = {',
    `    ${fileEntry(place, name)}`,
    '  }',
    '}',
    '',
  ].join('\n');
};
