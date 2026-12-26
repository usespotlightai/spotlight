// Which change has to come before which, read from what the changed code defines and uses.
//
//   one file defines send, another calls the send it imports from there    // → the call uses the definition
//   both are removed    // → the definition goes after its use is gone
//   the definition is kept, or did not change    // → nothing between them
//   a test calls it    // → the test uses it, and covers its change
import { indexedFacts } from '@change-review/domain/services/symbol-links';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import type {
  IndexedFile,
  IndexedImport,
  IndexedReference,
  SourceSide,
  SymbolKind,
} from '@change-review/domain/value-objects/symbol-index.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const NAME = 'send';

const DEFINING = 'src/mail.ts';

const USING = 'src/page.ts';

// How the using file gets at the name, as a language server reads it.
const WAYS = {
  'imports it': { imported: NAME, local: NAME, through: false },
  'imports it under another name': {
    imported: NAME,
    local: 'post',
    through: false,
  },
  'imports the default': { imported: 'default', local: 'post', through: false },
  'imports the module and names it there': {
    imported: '*',
    local: 'mail',
    through: true,
  },
  'imports something else of that name': {
    imported: 'receive',
    local: NAME,
    through: false,
  },
  'imports what cannot be found': {
    imported: NAME,
    local: NAME,
    through: false,
  },
} as const;

type Import = keyof typeof WAYS;

const ALL_WAYS = [
  'imports it',
  'imports it under another name',
  'imports the default',
  'imports the module and names it there',
  'imports something else of that name',
  'imports what cannot be found',
  'shares its package, without an import',
  'calls it on an object, from the package',
  'calls it on an object, from elsewhere',
] as const;

type Way = (typeof ALL_WAYS)[number];

const EXPORTS = {
  'as it is named': [NAME],
  'under another name': ['receive'],
  'as the default': ['default'],
  'not said': [],
} as const;

type Exported = keyof typeof EXPORTS;

const ALL_EXPORTS = [
  'as it is named',
  'under another name',
  'as the default',
  'not said',
] as const satisfies readonly Exported[];

const KINDS = [
  'function',
  'type',
  'method',
] as const satisfies readonly SymbolKind[];

// What the change leaves of the definition: only told of code that was there before.
const LEFT = [
  'nothing',
  'the same',
  'only a type',
  'only a constant',
  'not known',
] as const;

type Left = (typeof LEFT)[number];

// A definition has three lines, and is named on the first.
const CHANGES = [
  'both',
  'only the definition',
  'only the use',
  'the use, and the last line of the definition',
  'the use, and the line below the definition',
] as const;

interface History {
  readonly way: Way;
  readonly kind: (typeof KINDS)[number];
  readonly exported: Exported;
  readonly changes: (typeof CHANGES)[number];
  // Null in the code after the change.
  readonly left: Left | null;
  readonly tests: 'none' | 'the using file' | 'the defining file';
}

const HISTORIES = ALL_WAYS.flatMap((way) =>
  KINDS.flatMap((kind) =>
    ALL_EXPORTS.flatMap((exported) =>
      CHANGES.flatMap((changes) =>
        [null, ...LEFT].flatMap((left) =>
          (['none', 'the using file', 'the defining file'] as const).map(
            (tests): History => ({
              way,
              kind,
              exported,
              changes,
              left,
              tests,
            }),
          ),
        ),
      ),
    ),
  ),
);

const isImport = (way: Way): way is Way & Import => way in WAYS;

// Whether the use is a use of the definition.
const isMeant = ({ way, kind, exported }: History): boolean => {
  const names: readonly string[] = EXPORTS[exported];

  switch (way) {
    case 'imports it':
    case 'imports it under another name':
    case 'imports the module and names it there':
      return names.length === 0 || names.includes(NAME);
    case 'imports the default':
      return names.includes('default');
    case 'imports something else of that name':
      return names.includes('receive');
    case 'shares its package, without an import':
      return kind !== 'method';
    case 'calls it on an object, from the package':
      return kind === 'method';
    case 'imports what cannot be found':
    case 'calls it on an object, from elsewhere':
      return false;
  }
};

const isKept = ({ kind, left }: History): boolean => {
  switch (left) {
    case null:
    case 'nothing':
      return false;
    case 'the same':
    // What was not read is not said to be gone.
    case 'not known':
      return true;
    case 'only a type':
      return kind === 'type';
    case 'only a constant':
      return kind === 'function';
  }
};

const DEFINES = HunkId.at(1);

const USES = HunkId.at(2);

const CHANGED_LINE = {
  both: 1,
  'only the definition': 1,
  'only the use': 9,
  'the use, and the last line of the definition': 3,
  'the use, and the line below the definition': 4,
} as const;

// A change of one line.
const fileOf = (
  path: string,
  id: HunkId,
  side: SourceSide,
  line: number,
): DiffFile => {
  const [oldLines, newLines, sign] =
    side === 'after' ? ([0, 1, '+'] as const) : ([1, 0, '-'] as const);
  const at = { oldStart: line - newLines, newStart: line - oldLines };

  return {
    path,
    previousPath: null,
    status: 'modified',
    binary: false,
    hunks: [
      {
        id,
        ...at,
        oldLines,
        newLines,
        patch: `@@ -${at.oldStart},${oldLines} +${at.newStart},${newLines} @@\n${sign}changed`,
      },
    ],
  };
};

const indexed = (
  path: string,
  side: SourceSide,
  over: Partial<IndexedFile>,
): IndexedFile => ({
  path,
  side,
  scope: [path],
  symbols: [],
  imports: [],
  references: [],
  routeUses: [],
  ...over,
});

const definition = (kind: SymbolKind, exported: Exported) => ({
  name: NAME,
  kind,
  line: 1,
  endLine: 3,
  exportedAs: EXPORTS[exported],
});

const useOf = (
  way: Way,
): { imports: IndexedImport[]; reference: IndexedReference } => {
  if (!isImport(way)) {
    return {
      imports: [],
      reference: {
        name: NAME,
        line: 1,
        through: way.startsWith('calls it on') ? 'mailer' : null,
      },
    };
  }

  const { imported, local, through } = WAYS[way];

  return {
    imports: [
      {
        local,
        imported,
        specifier: './mail',
        resolved: way === 'imports what cannot be found' ? [] : [DEFINING],
        project: true,
      },
    ],
    reference: {
      name: through ? NAME : local,
      line: 1,
      through: through ? local : null,
    },
  };
};

const LEFT_KIND = {
  'only a type': 'type',
  'only a constant': 'constant',
} as const;

const leftOf = ({ left, kind, exported }: History): IndexedFile[] => {
  switch (left) {
    case null:
    case 'not known':
      return [];
    case 'nothing':
      return [indexed(DEFINING, 'after', {})];
    case 'the same':
      return [
        indexed(DEFINING, 'after', { symbols: [definition(kind, exported)] }),
      ];
    case 'only a type':
    case 'only a constant':
      return [
        indexed(DEFINING, 'after', {
          symbols: [definition(LEFT_KIND[left], exported)],
        }),
      ];
  }
};

oracleProperty({
  id: 'change-review-symbol-links',
  law: {
    statement:
      'A changed use of a definition that changed too is linked to it: new code uses the definition, and a definition that is removed goes after the removal of its use. A use means the definition when it imports it as that is exported, under any name of its own, or names it within the package; a call on an object means a method of the package. There is no link when one of them did not change, when the change keeps the definition as a value, a type or a method as it was, when the code after the change was not read, or from code to a test. The change of a definition is one of its first line, where it is named. A test that imports what changed also covers that change, on whichever line of the definition it is. An import within the project that leads nowhere in the change is named beside the code.',
    authority:
      "symbol-links.spec.ts: 'links a use to the import it resolves through, not to any same-named symbol', 'links a method call to the few changes that define that method', 'keeps a removed definition after the removal of what used it', 'links no removal when a function becomes an arrow function constant', 'links a removal of a value that the change leaves only as a type', 'links no removal where the changed file was not indexed after the change' and 'draws no link from product code to a test file'.",
    limits:
      'One definition and one use, in a file each; the definition has three lines, and one line of a file changes. Routes, classes that hold a method of the same name, renamed files, and names with too many definers are in symbol-links.spec.ts. How the index is read from code is in the specs of the indexer.',
  },
  owns: [
    'src/contexts/change-review/domain/services/symbol-links.ts#indexedFacts',
  ],
  histories: HISTORIES,
  label: ({ way, kind, exported, changes, left, tests }) =>
    `a ${kind} exported ${exported}; one ${way}; ${changes} changed${left === null ? '' : `, before the change, which leaves ${left}`}; tests: ${tests}`,
  model: (history) => {
    const { way, changes, left, tests } = history;
    const linked =
      isMeant(history) &&
      changes === 'both' &&
      tests !== 'the defining file' &&
      !isKept(history);

    return {
      links: linked
        ? [
            left === null
              ? { kind: 'uses', from: USES, to: DEFINES }
              : { kind: 'removes', from: DEFINES, to: USES },
          ]
        : [],
      covers:
        isMeant(history) &&
        isImport(way) &&
        (changes === 'both' ||
          changes === 'the use, and the last line of the definition') &&
        left === null &&
        tests === 'the using file',
      outside:
        way === 'imports what cannot be found' &&
        changes !== 'only the definition'
          ? [`${NAME} from ./mail`]
          : [],
    };
  },
  driver: noting((history, observe) => {
    const { way, kind, exported, changes, left, tests } = history;
    const side: SourceSide = left === null ? 'after' : 'before';
    const { imports, reference } = useOf(way);
    const facts = indexedFacts(
      Diff.of([
        fileOf(DEFINING, DEFINES, side, CHANGED_LINE[changes]),
        fileOf(USING, USES, side, changes === 'only the definition' ? 9 : 1),
      ]),
      {
        files: [
          indexed(DEFINING, side, { symbols: [definition(kind, exported)] }),
          indexed(USING, side, {
            scope:
              way.endsWith('without an import') || way.endsWith('the package')
                ? [USING, DEFINING]
                : [USING],
            imports,
            references: [reference],
          }),
          ...leftOf(history),
        ],
      },
      (path) =>
        (tests === 'the using file' && path === USING) ||
        (tests === 'the defining file' && path === DEFINING),
    );

    observe(
      'links',
      facts.links.map((each) => ({
        kind: each.kind,
        from: each.from,
        to: each.to,
      })),
    );
    observe(
      'covers',
      facts.tests.some((each) => each.from === USES && each.to === DEFINES),
    );
    observe('outside', facts.outside.get(USES) ?? []);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'links',
      'a use is linked to what it means, and to nothing else',
      seen(observations, 'links'),
      expected.links,
    ) ??
    differs(
      'covers',
      'a test covers the change it imports',
      seen(observations, 'covers'),
      expected.covers,
    ) ??
    differs(
      'outside',
      'an import that leads nowhere in the change is named',
      seen(observations, 'outside'),
      expected.outside,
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
      name: 'a use is not linked',
      law: 'a use is linked to what it means, and to nothing else',
      history: { enumerated: 0 },
      corrupt: saying('links', []),
    },
    {
      name: 'code covers code',
      law: 'a test covers the change it imports',
      history: { enumerated: 0 },
      corrupt: saying('covers', true),
    },
    {
      name: 'an import that was found is named',
      law: 'an import that leads nowhere in the change is named',
      history: { enumerated: 0 },
      corrupt: saying('outside', ['send from ./mail']),
    },
  ],
});
