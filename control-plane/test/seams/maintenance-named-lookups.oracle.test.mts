// Whether a text names a file that was read, or a text that was searched for.
//
//   UserService in 'the userservice (sign-in)'  // → yes
//   UserService in 'UserServiceImpl'            // → no
import { namesLookup } from '@maintenance/domain/services/wasted-lookups';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// What each lookup is written as in a text, and whether it is long and special enough to be told by.
const LOOKUPS = [
  {
    kind: 'search',
    target: 'UserService',
    shown: 'UserService',
    telling: true,
  },
  {
    kind: 'search',
    target: 'UserService',
    shown: 'userservice',
    telling: true,
  },
  {
    kind: 'search',
    target: 'retry policy',
    shown: 'retry \n policy',
    telling: true,
  },
  {
    kind: 'search',
    target: 'fooBar\\(x\\)',
    shown: 'fooBar(x)',
    telling: true,
  },
  {
    kind: 'search',
    target: 'user-service',
    shown: 'user-service',
    telling: true,
  },
  { kind: 'search', target: 'TODO12', shown: 'TODO12', telling: true },
  { kind: 'search', target: 'TODO1', shown: 'TODO1', telling: false },
  { kind: 'search', target: 'Settings', shown: 'Settings', telling: false },
  { kind: 'search', target: '123456', shown: '123456', telling: false },
  {
    kind: 'search',
    target: 'User.*Service',
    shown: 'User.*Service',
    telling: false,
  },
  {
    kind: 'read',
    target: 'repo/src/app.ts',
    shown: 'repo/src/app.ts',
    telling: true,
  },
  { kind: 'read', target: 'src/a.ts', shown: 'src/a.ts', telling: true },
  // One plain word, and a path with signs of a pattern: only a search needs more than that.
  { kind: 'read', target: 'Dockerfile', shown: 'Dockerfile', telling: true },
  {
    kind: 'read',
    target: 'app/[id]/page.tsx',
    shown: 'app/[id]/page.tsx',
    telling: true,
  },
  { kind: 'read', target: '123456', shown: '123456', telling: false },
  { kind: 'read', target: 'a.ts', shown: 'a.ts', telling: false },
  {
    kind: 'read',
    target: 'repo/src/app.ts',
    shown: 'REPO/src/app.ts',
    telling: false,
  },
] as const;

type Kind = (typeof LOOKUPS)[number]['kind'];

// What stands before and after it, and for which kinds that leaves it whole.
const BOTH = ['search', 'read'] as const;
const BEFORE = {
  '': BOTH,
  'see ': BOTH,
  '\n': BOTH,
  '(': BOTH,
  '"': BOTH,
  ': ': BOTH,
  '/workspace/': BOTH,
  './': BOTH,
  // A path in another folder is another path, and a dash does not end a word.
  'other/': ['search'],
  '-': ['search'],
  my: [],
  '9': [],
  _: [],
} as const satisfies Record<string, readonly Kind[]>;
const AFTER = {
  '': BOTH,
  ' here': BOTH,
  '\n': BOTH,
  ')': BOTH,
  '`': BOTH,
  '.': BOTH,
  ':12: export': BOTH,
  '/index.ts': ['search'],
  '.bak': ['search'],
  '-old': ['search'],
  x: [],
  '2': [],
  _: [],
} as const satisfies Record<string, readonly Kind[]>;

const leaves = (
  around: Readonly<Record<string, readonly Kind[]>>,
  text: string,
  kind: Kind,
): boolean => around[text].includes(kind);

oracleProperty({
  id: 'maintenance-named-lookups',
  law: {
    statement:
      'A text names a search when it holds the searched words, in any case and with any spaces between them, not inside a longer word. It names a read file when it holds its path, not as part of a longer one. A lookup of under six characters or without a letter is never named, and neither is a search for one plain word or for a pattern.',
    authority:
      "wasted-lookups.spec.ts: 'names a path at a path boundary, whatever the workspace or task folder before it', 'does not name a longer path, another folder or another case', 'names the searched text as a whole word, in any case', 'matches no search for one plain word or for text without a letter'. The generated test it replaces: 'names a specific key wherever it stands between separators'.",
    limits:
      'Letters outside A to Z count as the end of a word. fooBar(x) ends in no letter, so a letter after it is not tried.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#namesLookup',
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#matcherOf',
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#literalOf',
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#isSpecific',
    'src/contexts/maintenance/domain/services/early-reads.ts#pathsShownIn',
  ],
  histories: LOOKUPS.flatMap((lookup) =>
    Object.keys(BEFORE).flatMap((before) =>
      Object.keys(AFTER).map((after) => ({ lookup, before, after })),
    ),
  ),
  label: ({ lookup, before, after }) =>
    `${lookup.kind} ${lookup.target} in ${JSON.stringify(before + lookup.shown + after)}`,
  resolve: (history) => history,
  model: ({ lookup, before, after }) =>
    lookup.telling &&
    leaves(BEFORE, before, lookup.kind) &&
    leaves(AFTER, after, lookup.kind),
  driver: noting(({ lookup, before, after }, observe) => {
    observe('named', namesLookup(`${before}${lookup.shown}${after}`, lookup));
    observe('in another text', namesLookup(`${before}nothing${after}`, lookup));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'in another text',
      'not where it is not',
      seen(observations, 'in another text'),
      false,
    ) ??
    differs(
      'named',
      'named as a whole',
      seen(observations, 'named'),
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
      name: 'it is named in another text',
      law: 'not where it is not',
      history: { enumerated: 0 },
      corrupt: saying('in another text', true),
    },
    {
      name: 'it is named inside a longer word',
      law: 'named as a whole',
      history: { enumerated: 0 },
      corrupt: saying('named', true),
    },
  ],
});
