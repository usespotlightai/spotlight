import type {
  LeftFile,
  MovedComment,
  SourceCaution,
} from '@replays/application/ports/station-source-editor.port';
import { startOf } from '@shared-kernel/domain/cut';

interface Edited {
  readonly teamKey: string;
  readonly lineKey: string;
  readonly cautions: readonly SourceCaution[];
  readonly leftFiles: readonly LeftFile[];
  readonly movedComments: readonly MovedComment[];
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
    case 'made-file-shared':
      return `## Check who else reads the file\n\nThis change updates a file that Spotlight made for this station. Terraform outside this folder, which Spotlight doesn't read, may read that file too.`;
  }
};

const leftText = (
  { field, path, instead }: LeftFile,
  isRevert: boolean,
): string =>
  instead === null
    ? `The ${field} is gone, so the station no longer reads \`${path}\`. Spotlight left that file because something else may use it. If nothing does, you can delete it.`
    : `${isRevert ? `The ${field} from before the change` : `The new ${field}`} is in \`${instead}\`. Spotlight left \`${path}\` unchanged because something else may use it. If nothing does, you can delete that file.`;

const MAX_SHOWN = 80;

// A piece of the file on one line, which mentions nobody.
const shown = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  const cut =
    line.length > MAX_SHOWN ? `${startOf(line, MAX_SHOWN - 1)}…` : line;

  return `\`${cut.replace(/@/g, '@\u200b').replace(/`/g, "'")}\``;
};

const commentsText = (moved: readonly MovedComment[]): string[] =>
  moved.length === 0
    ? []
    : [
        '## Check the comments',
        moved
          .map(
            ({ field, comment, was, now }) =>
              `- In \`${field}\`, the comment ${shown(comment)} was at ${shown(was)}. Now it's at ${shown(now)}. Check that it still fits.`,
          )
          .join('\n'),
      ];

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
    ...commentsText(edited.movedComments),
    ...rest.slice(sections),
  ].join('\n\n');
};
