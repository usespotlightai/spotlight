// Which version of a catalog item a team gets for the version constraint it wrote.
//
//   ~> 1.2, of 1.2.0, 1.10.0 and 2.0.0       // → 1.10.0
//   ~> 1, of 1.2.0, 1.10.0 and 2.0.0         // → 1.10.0, where Terraform takes 2.0.0
//   ~> 1.2.3, of 1.2.0, 1.2.10 and 1.3.0     // → 1.2.10
//   >= 1.0, < 1.3, of 1.2.10, 1.3.0 and 1.2.3 // → 1.2.10
//   1.2, of 1.2.3 and 1.3.0                  // → none: 1.2 is 1.2.0
//   >= 1.2.0-beta1                           // → refused, as anything that Spotlight cannot read
import { ResolveCatalogItemHandler } from '@catalog/application/queries/handlers/resolve-catalog-item.handler';
import { ResolveCatalogItemQuery } from '@catalog/application/queries/resolve-catalog-item.query';
import {
  type CatalogItem,
  type CatalogKind,
  CatalogSkill,
  CatalogTool,
} from '@catalog/domain/entities/catalog-item.entity';
import { CatalogName } from '@catalog/domain/value-objects/catalog-name.vo';
import { CatalogVersion } from '@catalog/domain/value-objects/catalog-version.vo';
import { StaticCatalog } from '@catalog/infrastructure/catalog/static-catalog';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';
import {
  LETS_THROUGH,
  UNREADABLE,
  VERSIONS,
} from './terraform-version-answers';

interface History {
  readonly written: string;
  readonly kind: CatalogKind;
  // The versions of the item, as the catalog lists them.
  readonly listed: readonly string[];
  // What the constraint asks for, or null where nobody can read it.
  readonly clauses: readonly string[] | null;
}

// Terraform gives ~> with one number no ceiling, and Spotlight stops at the next major version.
const ONE_NUMBER = /^~> (\d+)$/;

const CLAUSES = Object.keys(LETS_THROUGH);

// The catalog lists them in no order.
const SHUFFLED = [...VERSIONS].sort((one, other) =>
  [...one].reverse().join('') < [...other].reverse().join('') ? -1 : 1,
);

const SPACINGS: readonly ((clauses: readonly string[]) => string)[] = [
  (clauses) => clauses.join(', '),
  (clauses) => clauses.map((each) => each.replace(' ', '')).join(','),
  (clauses) =>
    `  ${clauses.map((each) => each.replace(' ', '  ')).join(' , ')} `,
];

// What Terraform reads and Spotlight does not.
const NOT_READ = [
  'v1.2',
  '01.2',
  '1.02.0',
  '1.2.3.4',
  '>= 1.2.0-beta1',
  '~> 1.2.0-rc1',
  '1.2.3+build',
] as const;

const choices: readonly (readonly string[])[] = [
  ...CLAUSES.map((each) => [each]),
  ...CLAUSES.flatMap((one) => CLAUSES.map((other) => [one, other])),
];

const HISTORIES: readonly History[] = [
  ...choices.map((clauses, index): History => ({
    written: SPACINGS[index % SPACINGS.length](clauses),
    kind: index % 2 === 0 ? 'tool' : 'skill',
    listed: SHUFFLED,
    clauses,
  })),
  ...orders(['1.2.3', '1.2.10', '1.10.0', '2.0.0']).flatMap((listed) =>
    ['>= 0', '~> 1.2', '~> 1.2.3', '< 1.10', '!= 2', '1.2.3'].map(
      (each): History => ({
        written: each,
        kind: 'tool',
        listed,
        clauses: [each],
      }),
    ),
  ),
  ...[...UNREADABLE, ...NOT_READ].flatMap((text) =>
    [text, `>= 1.0, ${text}`, `${text}, >= 1.0`].map((written): History => ({
      written,
      kind: 'skill',
      listed: SHUFFLED,
      clauses: null,
    })),
  ),
];

const letsThrough = (clause: string): readonly string[] => {
  if (clause === '>= 0') {
    return VERSIONS;
  }

  if (clause === '!= 2') {
    return VERSIONS.filter((each) => each !== '2.0.0');
  }

  const inTerraform = LETS_THROUGH[clause].split(' ');
  const major = ONE_NUMBER.exec(clause)?.[1];

  return major === undefined
    ? inTerraform
    : inTerraform.filter((each) => each.startsWith(`${major}.`));
};

const itemOf = (
  kind: CatalogKind,
  name: string,
  version: string,
): CatalogItem => {
  const metadata = {
    name: CatalogName.of(name),
    version: CatalogVersion.of(version),
    description: `The ${kind} ${name}, ${version}.`,
  };

  return kind === 'tool'
    ? CatalogTool.of(metadata, [])
    : CatalogSkill.of(metadata, [{ path: 'SKILL.md', text: version }]);
};

const ADA = PersonPrincipal.of(UserId.of('ada'));

// Who may see a workspace: ada sees ws_1.
const access = partial<WorkspaceAccessPort>({
  permissionsIn: (workspaceId, principal) =>
    Promise.resolve(
      workspaceId.value === 'ws_1' && principal === ADA
        ? {
            workspaceId,
            slug: 'acme',
            plans: true,
            configures: true,
            scopes: new Set(),
            isAdmin: false,
          }
        : null,
    ),
});

const picked = async (
  { kind, written }: History,
  versions: readonly string[],
): Promise<string> => {
  const other = kind === 'tool' ? 'skill' : 'tool';
  const handler = new ResolveCatalogItemHandler(
    access,
    // Newer ones belong to an item with another name, and to one of the other kind.
    new StaticCatalog([
      itemOf(kind, 'fetch-pages', '1.99.99'),
      itemOf(kind, 'fetch-pages', '99.0.0'),
      ...versions.map((each) => itemOf(kind, 'fetch-page', each)),
      itemOf(other, 'fetch-page', '1.98.0'),
    ]),
  );
  const answer = await handler.execute(
    new ResolveCatalogItemQuery('ws_1', kind, 'fetch-page', written, ADA),
  );

  if (answer?.outcome !== 'resolved') {
    return answer?.outcome ?? 'not found';
  }

  return answer.item.id === `catalog.fetch-page@${answer.item.version}` &&
    answer.item.kind === kind
    ? answer.item.version
    : `another item: ${answer.item.id}`;
};

oracleProperty({
  id: 'catalog-version-constraint',
  law: {
    statement:
      'A version constraint lets through the versions that Terraform lets through, but ~> with a single number, such as ~> 1, stops at the next major version, where Terraform sets no upper limit. A team gets the newest of them that its catalog has under that name, in whatever order the catalog lists them. Where that one is not there, the team gets the next newest, down to none; it never gets a version outside of its constraint. Clauses joined by a comma hold all at once, however they are spaced. A constraint of which Spotlight cannot read a part is refused as a whole: a pre-release, a leading v, a leading zero, a fourth number and all that Terraform cannot read either.',
    authority:
      "version-constraint.vo.spec.ts: 'a version constraint, written as Terraform writes one', 'satisfies every clause at once' and 'rejects what is not a constraint, naming the part it could not read'. The answers are those of Terraform's own library, in terraform-version-answers.ts. That the newest one is taken is what newestMatching is for, in newest-matching.ts.",
    limits:
      'One or two clauses, twelve written versions and fifteen listed ones. A catalog holds no pre-releases, since a catalog version is three numbers, and Spotlight knows no yanked versions, so neither can be picked. Numbers of more than two digits are not here. What the refusal or the lack of a version says is not said.',
  },
  owns: [
    'src/contexts/catalog/domain/value-objects/version-constraint.vo.ts#VersionConstraint.of',
    'src/contexts/catalog/domain/value-objects/version-constraint.vo.ts#VersionConstraint.matches',
    'src/contexts/catalog/domain/services/newest-matching.ts#newestMatching',
    'src/contexts/catalog/domain/value-objects/catalog-version.vo.ts#CatalogVersion.compare',
  ],
  histories: HISTORIES,
  label: ({ written, kind, listed }) =>
    `"${written}" for a ${kind}, of ${listed.length === SHUFFLED.length ? 'all versions' : listed.join() || 'none'}`,
  model: ({ clauses, listed }): readonly string[] =>
    clauses === null
      ? ['invalid']
      : [
          ...VERSIONS.filter(
            (each) =>
              listed.includes(each) &&
              clauses.every((clause) => letsThrough(clause).includes(each)),
          ).reverse(),
          'unmatched',
        ],
  driver: noting(async (history, observe) => {
    const answers: string[] = [];
    let left = history.listed;

    // Each version that is picked leaves the catalog, until nothing is.
    for (;;) {
      const answer = await picked(history, left);

      answers.push(answer);

      if (!left.includes(answer)) {
        break;
      }

      left = left.filter((each) => each !== answer);
    }

    observe('picked', answers);
  }),
  check: (_history, observations, expected: readonly string[]): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'picked',
      'the newest version inside the constraint, then the next',
      seen(observations, 'picked'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a version outside of the constraint is picked',
      law: 'the newest version inside the constraint, then the next',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) => each.clauses?.join() === '~> 1.2.3',
        ),
      },
      corrupt: saying('picked', ['1.3.0', '1.2.10', '1.2.3', 'unmatched']),
    },
    {
      name: '~> 1 goes on past 2.0.0, as in Terraform',
      law: 'the newest version inside the constraint, then the next',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) => each.clauses?.join() === '~> 1',
        ),
      },
      corrupt: saying('picked', [
        ...LETS_THROUGH['~> 1'].split(' ').reverse(),
        'unmatched',
      ]),
    },
    {
      name: 'a pre-release is taken for its release',
      law: 'the newest version inside the constraint, then the next',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) => each.written === '>= 1.2.0-beta1',
        ),
      },
      corrupt: saying('picked', ['10.0.0', 'unmatched']),
    },
  ],
});
