// What kind of work a pull request is, read from its change stack, its title, or its branch, in that order.
//
//   stack: fix, fix, feature; title 'Add export'  // → fix
//   title 'Widgets', branch 'chore/deps'          // → chore
import { pullRequestTypeOf } from '@insights/domain/services/pull-request-types';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// Texts, and what each says.
const TITLES = {
  'feat(api): export': 'feature',
  'Fix the export': 'fix',
  'refactor!: split it': 'refactor',
  'Add unit tests': 'tests',
  'Bump the parser': 'chore',
  'constructor: widgets': null,
  Widgets: null,
} as const;
const BRANCHES = {
  'fix/export': 'fix',
  'chore-deps': 'chore',
  'ada/export': null,
} as const;

type Title = keyof typeof TITLES;
type Branch = keyof typeof BRANCHES;

const TITLE_NAMES = [
  'feat(api): export',
  'Fix the export',
  'refactor!: split it',
  'Add unit tests',
  'Bump the parser',
  'constructor: widgets',
  'Widgets',
] as const satisfies readonly Title[];
const BRANCH_NAMES = [
  'fix/export',
  'chore-deps',
  'ada/export',
] as const satisfies readonly Branch[];

interface History {
  readonly cohorts: readonly Title[];
  readonly title: Title;
  readonly branch: Branch;
}

const HISTORIES: readonly History[] = [
  ...sequences(TITLE_NAMES, 3).flatMap((cohorts): readonly History[] => [
    { cohorts, title: 'Widgets', branch: 'ada/export' },
    { cohorts, title: 'Widgets', branch: 'fix/export' },
    { cohorts, title: 'Add unit tests', branch: 'chore-deps' },
  ]),
  ...TITLE_NAMES.flatMap((title) =>
    BRANCH_NAMES.map((branch): History => ({ cohorts: [], title, branch })),
  ),
];

// In the order that breaks a tie.
const LISTED = ['feature', 'fix', 'refactor', 'tests', 'chore'] as const;

oracleProperty({
  id: 'insights-pull-request-kinds',
  law: {
    statement:
      'A pull request is the kind most of its change stack’s cohorts are, a tie going to the one listed first. Without any that says, it is what its title says, then its branch, and otherwise other.',
    authority:
      "pull-request-types.spec.ts: 'takes the change stack’s cohorts over the title where there are some', 'reads a cohort’s intent where its title says nothing', 'breaks a tie between cohorts in the order the types are listed', 'falls back to the branch name where the title says nothing', and 'calls a pull request it cannot read other'.",
    limits: 'Not every word a title can start with.',
  },
  owns: [
    'src/contexts/insights/domain/services/pull-request-types.ts#pullRequestTypeOf',
    'src/contexts/insights/domain/services/pull-request-types.ts#typeOfChanges',
    'src/contexts/insights/domain/services/pull-request-types.ts#mostOf',
    'src/contexts/insights/domain/services/pull-request-types.ts#typeOfTitle',
  ],
  histories: HISTORIES,
  label: ({ cohorts, title, branch }) =>
    `${cohorts.join(' + ') || 'no stack'}; ${title}; ${branch}`,
  resolve: (history) => history,
  model: ({ cohorts, title, branch }) => {
    const said = cohorts.map((each) => TITLES[each]);
    const times = (kind: (typeof LISTED)[number]) =>
      said.filter((each) => each === kind).length;
    const most = Math.max(...LISTED.map(times));

    return (
      (most > 0 ? LISTED.find((each) => times(each) === most) : undefined) ??
      TITLES[title] ??
      BRANCHES[branch] ??
      'other'
    );
  },
  driver: noting(({ cohorts, title, branch }, observe) => {
    observe('kind', {
      // A cohort says it in its title, or in its intent alone.
      titled: pullRequestTypeOf({
        changeTitles: cohorts,
        changeIntents: cohorts.map(() => ''),
        title,
        branch,
      }),
      intended: pullRequestTypeOf({
        changeTitles: cohorts.map(() => 'Widgets'),
        changeIntents: cohorts,
        title,
        branch,
      }),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kind',
      'its stack, its title, then its branch',
      seen(observations, 'kind'),
      {
        titled: expected,
        intended: expected,
      },
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'its stack, its title, then its branch',
      history: { enumerated: 1 },
      corrupt: saying('kind', 'nothing'),
    },
  ],
});
