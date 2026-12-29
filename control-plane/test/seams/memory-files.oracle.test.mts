// A memory as a markdown file: what Spotlight writes into a pull request, it reads back when the team applies it.
//
//   "---\nrepository: a/b\n---\nhi", about no repository  // → read as those four lines, about no repository
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetCompiler } from '@memory/infrastructure/compilers/memory-set.compile';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// Lines that could be taken for the frontmatter, or for YAML in it.
const LINES = [
  'Uploads retry.',
  '---',
  '--- ',
  'repository: a/b',
  '  - "it\'s": [#1]',
  '',
] as const;

const ENDS = { LF: '\n', CRLF: '\r\n' } as const;

const ABOUTS = {
  'no repository': { repository: null, paths: [] },
  'a repository': { repository: 'acme/api', paths: [] },
  'two paths': { repository: 'acme/my.repo_2', paths: ['src/up', 'docs'] },
  'paths that YAML reads as something else': {
    repository: 'acme/123',
    paths: [
      'true',
      '12',
      'null',
      '- src',
      '*.ts',
      'a: b # c',
      '"src"',
      "it's/[x]",
      '日本/ü.ts',
      '---',
    ],
  },
  'one path twice': { repository: 'acme/api', paths: ['src', 'src'] },
  'as many paths as a memory may have': {
    repository: 'acme/api',
    paths: Array.from({ length: 20 }, (_, at) => `src/${at}`),
  },
} as const;

type About = keyof typeof ABOUTS;

const ALL_ABOUTS: readonly About[] = [
  'no repository',
  'a repository',
  'two paths',
  'paths that YAML reads as something else',
  'one path twice',
  'as many paths as a memory may have',
];

interface History {
  readonly lines: readonly string[];
  readonly ends: keyof typeof ENDS;
  readonly about: About;
}

const bodyOf = ({ lines, ends }: History): string => lines.join(ENDS[ends]);

oracleProperty({
  id: 'memory-files',
  law: {
    statement:
      'A memory that Spotlight writes as a file is read back as it was: what to remember, without blanks around it, its repository and each of its paths once. That holds whatever its lines look like. Written again it is the same file, byte for byte.',
    authority:
      "MemoryFile in memory-file.vo.ts, at render: 'A memory about no repository that opens with a --- line gets an empty frontmatter block first, so it reads back as it is.' memory-file.vo.spec.ts: 'reads back a memory with no repository whose first line is ---, as it is'. This oracle replaced the property 'reads back what it writes, byte for byte' of that spec.",
    limits:
      'Files Spotlight wrote. What is wrong with one a person wrote is in plain tests.',
  },
  owns: [
    'src/contexts/memory/domain/value-objects/memory-file.vo.ts#MemoryFile.render',
    'src/contexts/memory/domain/value-objects/memory-file.vo.ts#MemoryFile.parse',
    'src/contexts/memory/domain/value-objects/memory-file.vo.ts#MemoryFile.of',
    'src/contexts/memory/domain/value-objects/memory-file.vo.ts#frontOf',
    'src/contexts/memory/domain/value-objects/memory-file.vo.ts#quoted',
    'src/contexts/memory/infrastructure/compilers/memory-set.compile.ts#MemorySetCompiler.compile',
  ],
  histories: sequences(LINES, 4)
    .filter((lines) => lines.some((each) => each !== ''))
    .flatMap((lines) =>
      (['LF', 'CRLF'] as const).flatMap((ends) =>
        ALL_ABOUTS.map((about): History => ({ lines, ends, about })),
      ),
    ),
  label: (history) =>
    `${JSON.stringify(bodyOf(history))}, about ${history.about}`,
  resolve: (history: History) => history,
  model: (history) => {
    const { repository, paths } = ABOUTS[history.about];

    return {
      remembers: bodyOf(history).trim(),
      repository,
      paths: [...new Set<string>(paths)],
    };
  },
  driver: noting((history, observe) => {
    const { repository, paths } = ABOUTS[history.about];
    const rendered = (file: {
      readonly body: MemoryBody;
      readonly repository: Repository | null;
      readonly paths: readonly MemoryPath[];
    }): string =>
      MemoryFile.render({
        body: file.body,
        scope: MemoryScope.of({
          teamId: TeamId.of('team_1'),
          repository: file.repository,
          paths: file.paths,
        }),
      });
    const text = rendered({
      body: MemoryBody.of(bodyOf(history)),
      repository: repository === null ? null : Repository.of(repository),
      paths: paths.map((each) => MemoryPath.of(each)),
    });
    const read = new MemorySetCompiler(new Sha256ContentHash()).compile({
      line: null,
      station: null,
      source: null,
      files: { uploads: text },
    });

    if (!read.ok) {
      throw new Error(read.problems.map((each) => each.reason).join('; '));
    }

    const [{ file }] = read.files;

    observe('read', {
      remembers: file.body.value,
      repository: file.repository && file.repository.value,
      paths: file.paths.map((each) => each.value),
    });
    observe('written again', rendered(file) === text && file.content === text);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'read',
      'read back as it was',
      seen(observations, 'read'),
      expected,
    ) ??
    differs(
      'written again',
      'the same file again',
      seen(observations, 'written again'),
      true,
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
      name: 'it reads nothing',
      law: 'read back as it was',
      history: { enumerated: 0 },
      corrupt: saying('read', null),
    },
    {
      name: 'it is written differently',
      law: 'the same file again',
      history: { enumerated: 0 },
      corrupt: saying('written again', false),
    },
  ],
});
