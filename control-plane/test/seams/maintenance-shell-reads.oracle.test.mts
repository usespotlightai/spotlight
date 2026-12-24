// Which files a shell command reads, wherever its folder changes take it.
//
//   cd docs && cat a.md; cd .. ; cat a.md  // → docs/a.md, then a.md
//   cd "$X" && cat a.md                    // → nothing: nobody knows where that is
import { shellLookupsOf } from '@maintenance/domain/services/shell-lookups';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const REPO = '/workspace/repo';

type Folder = string | null;

const within = (folder: Folder, name: string): string[] =>
  folder !== null &&
  (folder === '/workspace' || folder.startsWith('/workspace/'))
    ? [`${folder}/${name}`]
    : [];

const parentOf = (folder: string): string =>
  folder.slice(0, folder.lastIndexOf('/')) || '/';

const childOf = (folder: string, name: string): string =>
  folder === '/' ? `/${name}` : `${folder}/${name}`;

interface Command {
  // Where it leaves the shell, which it leaves as it was when it says nothing.
  readonly goes?: (from: Folder) => Folder;
  readonly reads?: (from: Folder) => readonly string[];
}

const COMMANDS: Readonly<Record<string, Command>> = {
  'cat a.md': { reads: (from) => within(from, 'a.md') },
  "sed -n '1,5p' docs/b.md": { reads: (from) => within(from, 'docs/b.md') },
  'head -n 5 ../c.md': {
    reads: (from) =>
      from === null || from === '/' ? [] : within(parentOf(from), 'c.md'),
  },
  'cat /workspace/api/d.md | head': { reads: () => ['/workspace/api/d.md'] },
  'cat /etc/hosts ~/e.md "$F" *.md': {},
  'echo "cat a.md"': {},
  'cat > f.md <<EOF\ncat a.md\nEOF': {},
  'sed -i s/a/b/ a.md': {},
  'cd docs': { goes: (from) => (from === null ? null : childOf(from, 'docs')) },
  'cd ..': { goes: (from) => (from === null ? null : parentOf(from)) },
  'cd /tmp': { goes: () => '/tmp' },
  'cd /workspace/web': { goes: () => '/workspace/web' },
  'cd "$X"': { goes: () => null },
  'cd -': { goes: () => null },
};

const NAMES = Object.keys(COMMANDS);

const commandOf = (name: string): Command => COMMANDS[name] ?? {};

const STARTS = ['/workspace', REPO, null] as const;

const BETWEEN = { 'a new line': '\n', 'a ;': '; ' } as const;

oracleProperty({
  id: 'maintenance-shell-reads',
  law: {
    statement:
      'A command reads the files that cat, head and sed -n name, from the folder the shell stands in then. A file outside the workspace, or in a folder nobody can tell, is not a read. The shell stays in the folder the last cd took it to.',
    authority:
      "shell-lookups.spec.ts: 'reads every file that cat, head, tail, less, nl and wc print, from the folder the shell stands in', 'finds no read and no search in a status, a test, an echo or a heredoc'. shell-lookups.ts: 'an agent’s shell keeps its folder from one command to the next'. The generated test it replaces: 'never reads outside the workspace, nor a path it did not resolve, whatever the command'.",
    limits:
      'At most three commands in a row, with a new line between them, or two with a ;. The options of each program and the searches are in shell-lookups.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/shell-lookups.ts#shellLookupsOf',
    'src/contexts/maintenance/domain/services/shell-lookups.ts#folderAfter',
    'src/contexts/maintenance/domain/services/shell-lookups.ts#resolvedIn',
    'src/contexts/maintenance/domain/services/shell-lookups.ts#filesIn',
  ],
  histories: [
    ...sequences(NAMES, 3).map((names) => ({
      names,
      between: 'a new line' as const,
    })),
    // Only a new line ends the text of a heredoc.
    ...sequences(NAMES, 2)
      .filter((names) => names.length === 2 && !names[0].includes('<<'))
      .map((names) => ({ names, between: 'a ;' as const })),
  ].flatMap((each) => STARTS.map((folder) => ({ ...each, folder }))),
  label: ({ folder, names, between }) =>
    `from ${folder ?? 'nobody knows where'}${between === 'a ;' ? ', on one line' : ''}: ${names.join('; ').replaceAll('\n', ' ⏎ ') || 'nothing'}`,
  resolve: (history) => history,
  model: ({ folder, names }) => {
    let at: Folder = folder;
    const reads: string[] = [];

    for (const name of names) {
      const { goes, reads: readsFrom } = commandOf(name);

      reads.push(...(readsFrom?.(at) ?? []));
      at = goes ? goes(at) : at;
    }

    return { reads: [...new Set(reads)], folder: at };
  },
  driver: noting(({ folder, names, between }, observe) => {
    const walked = shellLookupsOf(names.join(BETWEEN[between]), folder);

    observe('reads', { reads: walked.lookups.reads, folder: walked.folder });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reads',
      'read from where the shell stands',
      seen(observations, 'reads'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'read from where the shell stands',
      history: { enumerated: 0 },
      corrupt: saying('reads', 'nothing'),
    },
  ],
});
