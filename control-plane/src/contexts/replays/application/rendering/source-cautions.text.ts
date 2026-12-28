import type {
  LeftFile,
  SourceCaution,
} from '@replays/application/ports/station-source-editor.port';

interface Edited {
  readonly teamKey: string;
  readonly lineKey: string;
  readonly cautions: readonly SourceCaution[];
  readonly leftFiles: readonly LeftFile[];
  // Whether it takes an accepted change back.
  readonly isRevert?: boolean;
}

const sectionOf = (
  caution: SourceCaution,
  { teamKey, lineKey }: Edited,
): string => {
  switch (caution) {
    case 'owner-unknown':
      return `## Check whose line this is\n\nTerraform works out which team the \`${lineKey}\` line in this file belongs to, so Spotlight can't tell whether it's the \`${teamKey}\` team's. It may also stand for lines of other teams, for example when two teams use this folder as a module. Then this change reaches all of them. Check that before you merge.`;
    case 'dynamic-stations':
      return `## Check the generated stations\n\nA \`dynamic "station"\` block adds more stations to the \`${lineKey}\` line. Spotlight can't tell which ones, and this change doesn't reach them. If one of them has the same key, edit it manually in the Terraform source.`;
  }
};

const leftText = (
  { field, path, instead }: LeftFile,
  isRevert: boolean,
): string =>
  `${isRevert ? `The ${field} from before the change` : `The new ${field}`} is in \`${instead}\`. Spotlight left \`${path}\` unchanged because something else may use it. If nothing does, you can delete that file.`;

/**
 * The description of a config pull request with which files stay behind, right behind its first paragraph, and what
 * Spotlight could not tell from the file, as the first of its sections.
 */
export const withSourceCautions = (body: string, edited: Edited): string => {
  const [first = '', ...rest] = body.split('\n\n');
  const heading = rest.findIndex((each) => each.startsWith('## '));
  const sections = heading === -1 ? rest.length : heading;

  return [
    first,
    ...edited.leftFiles.map((each) => leftText(each, edited.isRevert === true)),
    ...rest.slice(0, sections),
    ...edited.cautions.map((each) => sectionOf(each, edited)),
    ...rest.slice(sections),
  ].join('\n\n');
};
