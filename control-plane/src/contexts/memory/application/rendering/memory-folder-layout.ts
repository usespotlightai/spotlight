import type { RunContext } from '@memory/domain/value-objects/run-context';

const WIDEST = 30;

const LEVELS = [
  { file: '<name>.md', text: 'the whole team' },
  { file: '<line>/<name>.md', text: 'a line' },
  { file: '<line>/<station>/<name>.md', text: 'a station of that line' },
] as const;

export interface FolderContents {
  readonly elsewhere: boolean;
}

const layout = (): string =>
  [
    '```',
    ...LEVELS.map((row) => `${row.file.padEnd(WIDEST)}${row.text}`),
    '```',
  ].join('\n');

const about = (runContext: RunContext, contents: FolderContents): string =>
  [
    'Each file is one memory, named by its key: its line and station when it has them, then its name. A file whose frontmatter names a repository and paths is about those paths.',
    contents.elsewhere && runContext.repositories.length > 0
      ? 'Some files were learned at other stations about the same repositories; check they still fit here.'
      : null,
  ]
    .filter(Boolean)
    .join(' ');

const looking = (runContext: RunContext): string =>
  [
    'Look there before you:',
    runContext.repositories.length > 0
      ? '- change code you do not know: grep for its path, since a memory may be about it;'
      : null,
    '- choose between approaches: grep for what you are deciding, since a rejected approach may already be written down;',
    '- chase a failure you cannot explain: grep for the error, the test or the service.',
  ]
    .filter(Boolean)
    .join('\n');

export const folderGuideAt = (
  runContext: RunContext,
  contents: FolderContents,
): string =>
  [layout(), about(runContext, contents), looking(runContext)].join('\n\n');
