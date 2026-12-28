import type {
  LeftFile,
  SourceCaution,
} from '@replays/application/ports/station-source-editor.port';

interface Edited {
  readonly teamKey: string;
  readonly lineKey: string;
  readonly cautions: readonly SourceCaution[];
  readonly leftFiles: readonly LeftFile[];
}

const sectionOf = (
  caution: SourceCaution,
  { teamKey, lineKey }: Edited,
): string => {
  switch (caution) {
    case 'owner-unknown':
      return `## Check whose line this is\n\nTerraform works out which team the \`${lineKey}\` line in this file belongs to, so Spotlight can't tell whether it's the \`${teamKey}\` team's. Check that before you merge.`;
    case 'dynamic-stations':
      return `## Check the generated stations\n\nA \`dynamic "station"\` block adds more stations to the \`${lineKey}\` line. Spotlight can't tell which ones, and this change doesn't reach them. If one of them has the same key, edit it manually in the Terraform source.`;
  }
};

const leftText = ({ field, path, instead }: LeftFile): string =>
  `The new ${field} is in \`${instead}\`. Spotlight left \`${path}\` unchanged because something else may use it. If nothing does, you can delete that file.`;

/**
 * The description of a config pull request with which files stay behind and what Spotlight could not tell from the
 * file, right behind its first paragraph.
 */
export const withSourceCautions = (body: string, edited: Edited): string => {
  const [first = '', ...rest] = body.split('\n\n');

  return [
    first,
    ...edited.leftFiles.map(leftText),
    ...edited.cautions.map((each) => sectionOf(each, edited)),
    ...rest,
  ].join('\n\n');
};
