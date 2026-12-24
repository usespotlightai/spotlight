// What a broken or odd shell command reads: never anything outside the workspace.
//
//   cat ' ../b.md  // → nothing, or a file of the workspace
import {
  SHELL_STARTS_IN,
  shellLookupsOf,
} from '@maintenance/domain/services/shell-lookups';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const WORDS = [
  'cat',
  'sed -n 1,5p',
  'grep -rn',
  'cd',
  '..',
  '/',
  '/tmp',
  'docs/a.md',
  '../../b.md',
  '~',
  '$X',
  '&&',
  '|',
  '>',
  "'",
  '"',
  '<<EOF',
  '\n',
  'EOF',
] as const;

// Followed by a read, so that whatever the words did to the shell shows.
const ENDINGS = ['', '; cat c.md', '; cat ../../../c.md'] as const;

oracleProperty({
  id: 'maintenance-shell-scraps',
  law: {
    statement:
      'Whatever the words of a command, each file it reads is a whole path in the workspace, and each text it searches for has something in it.',
    authority:
      "That each path is whole and in the workspace is the code's own rule. The generated test it replaces: 'never reads outside the workspace, nor a path it did not resolve, whatever the command'.",
    limits:
      'At most three words and an ending; the generated test drew longer commands. What such a command does read is not told. For whole commands, maintenance-shell-reads tells it.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/shell-lookups.ts#shellLookupsOf',
    'src/contexts/maintenance/domain/services/shell-lookups.ts#filesIn',
  ],
  histories: sequences(WORDS, 3).flatMap((words) =>
    ENDINGS.map((ending) => words.join(' ') + ending),
  ),
  label: (command) => JSON.stringify(command),
  resolve: (command: string) => command,
  model: () => ({ outside: [], blank: 0 }),
  driver: noting((command, observe) => {
    const walks = [SHELL_STARTS_IN, '/workspace/repo', null].map(
      (folder) => shellLookupsOf(command, folder).lookups,
    );

    observe('lookups', {
      outside: walks
        .flatMap((each) => each.reads)
        .filter(
          (read) =>
            !/^\/workspace\/[^\s$~*]+$/.test(read) ||
            read.split('/').includes('..'),
        ),
      blank: walks
        .flatMap((each) => each.searches)
        .filter((each) => each.pattern.trim() === '').length,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'lookups',
      'only in the workspace',
      seen(observations, 'lookups'),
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
      name: 'it reads a file of the machine',
      law: 'only in the workspace',
      history: { enumerated: 0 },
      corrupt: saying('lookups', { outside: ['/etc/hosts'], blank: 0 }),
    },
  ],
});
