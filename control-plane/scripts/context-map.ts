// oxlint-disable no-console -- a command-line tool reports on the terminal
// Checks the context map against the code, and writes or checks what it generates:
// .dependency-cruiser.cjs and docs/context-map.md. `--write` writes them; without it, a stale one fails.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import * as ts from 'typescript/ast';

import {
  CONCEPTS,
  type Concept,
  CONTEXT_NAMES,
  type ContextName,
  CONTEXTS,
  PUBLIC_MODULE,
} from '@/context-map';

import { reachableFrom } from '../test/architecture/context-dependencies';
import {
  contextOf,
  CONTEXTS as CONTEXT_FOLDERS,
  descendants,
  SOURCE_ROOT,
  sourceFile,
  sourceFiles,
} from '../test/architecture/source-index';

const ROOT = resolve(__dirname, '..');
const CRUISER_CONFIG = '.dependency-cruiser.cjs';
const MAP_DOC = 'docs/context-map.md';
const KNOWN_REPORT = 'arch/known-violations.md';
const KNOWN_IMPORTS = 'arch/known-violations.json';
const IMPORT_TAGS = 'arch/known-violation-tags.json';
const KNOWN_SQL = 'arch/raw-sql.known.json';

const reachedFrom = (context: ContextName): ContextName[] => {
  const reached = reachableFrom(context);

  return CONTEXT_NAMES.filter((other) => reached.has(other));
};

const downstreamOf = (context: ContextName): ContextName[] =>
  CONTEXT_NAMES.filter((other) => reachedFrom(other).includes(context));

const consumersOf = (concept: Concept): readonly ContextName[] =>
  concept.consumers === 'downstream'
    ? downstreamOf(concept.owner)
    : concept.consumers;

const exists = (path: string): boolean => existsSync(join(SOURCE_ROOT, path));

const mapProblems = (): string[] => {
  const folders = [...CONTEXT_FOLDERS].sort().join(', ');
  const named = [...CONTEXT_NAMES].sort().join(', ');
  const cycles = CONTEXT_NAMES.filter((context) =>
    reachedFrom(context).includes(context),
  ).map((context) => `${context} reaches itself: the map has a cycle`);
  const paths = Object.entries(CONCEPTS).flatMap(([id, concept]) => [
    ...[
      concept.rule.at,
      ...concept.publishedAs.map((each) => each.at),
      ...concept.rederivedIn.map((each) => each.at),
    ]
      .filter((path) => !exists(path))
      .map((path) => `${id}: ${path} does not exist`),
    ...(exists(concept.rule.at) &&
    !declares(concept.rule.at, concept.rule.symbol)
      ? [`${id}: ${concept.rule.at} declares no ${concept.rule.symbol}`]
      : []),
    ...(contextOf(concept.rule.at) === concept.owner
      ? []
      : [`${id}: its rule lives outside its owner, ${concept.owner}`]),
  ]);

  return [
    ...(folders === named
      ? []
      : [`src/contexts holds ${folders}, but the map names ${named}`]),
    ...cycles,
    ...paths,
  ];
};

type Declared = { readonly name: string; readonly at: string };

const nameOf = (node: ts.Node): string | null => {
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isVariableDeclaration(node)) &&
    node.name !== undefined &&
    ts.isIdentifier(node.name)
  ) {
    return node.name.text;
  }

  return null;
};

// Whether the file declares the name (a function, class, method, accessor or variable), not only mentions it.
const declares = (path: string, name: string): boolean =>
  descendants(
    sourceFile(path).tree,
    (node): node is ts.Node => nameOf(node) === name,
  ).length > 0;

// Every declaration of a concept's name outside its owner, as `path#name`.
const declaredOutsideOwners = (): Declared[] => {
  const owners = new Map(
    Object.values(CONCEPTS).flatMap((concept) =>
      concept.names.map((name) => [name, concept.owner] as const),
    ),
  );

  return sourceFiles().flatMap((file) =>
    descendants(file.tree, (node): node is ts.Node => nameOf(node) !== null)
      .map((node) => nameOf(node) ?? '')
      .filter((name) => {
        const owner = owners.get(name);

        return owner !== undefined && contextOf(file.path) !== owner;
      })
      .map((name) => ({ name, at: file.path })),
  );
};

const vocabularyProblems = (): string[] => {
  const found = declaredOutsideOwners();
  const listed = Object.entries(CONCEPTS).flatMap(([id, concept]) =>
    concept.rederivedIn.flatMap((each) =>
      each.name === undefined ? [] : [{ id, name: each.name, at: each.at }],
    ),
  );
  const isListed = (declared: Declared): boolean =>
    listed.some(
      (each) => each.name === declared.name && each.at === declared.at,
    );
  const isFound = (each: Declared): boolean =>
    found.some(
      (declared) => declared.name === each.name && declared.at === each.at,
    );
  const owning = (name: string): string =>
    Object.entries(CONCEPTS).find(([, concept]) =>
      concept.names.includes(name),
    )?.[0] ?? '';

  return [
    ...found
      .filter((declared) => !isListed(declared))
      .map(
        (declared) =>
          `${declared.at} declares ${declared.name}, a name of the concept ${owning(declared.name)} that ${new Map(Object.entries(CONCEPTS)).get(owning(declared.name))?.owner} owns. Consume the owner's published answer, or list the re-derivation in src/context-map.ts with its finding.`,
      ),
    ...listed
      .filter((each) => !isFound(each))
      .map(
        (each) =>
          `${each.at} no longer declares ${each.name}: remove it from ${each.id}.rederivedIn in src/context-map.ts`,
      ),
  ];
};

const escaped = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ADAPTERS =
  '^src/contexts/[^/]+/(infrastructure|testing)/|\\.(spec|fake-spec)\\.ts$';

const publicPaths = (
  context: ContextName,
  { adapters }: { adapters: boolean },
): string[] => [
  ...[
    ...PUBLIC_MODULE.everywhere,
    ...(adapters ? PUBLIC_MODULE.adaptersOnly : []),
  ].map((path) => `^src/contexts/${context}/${escaped(path)}`),
  `^src/contexts/${context}/${escaped(PUBLIC_MODULE.module.replace('{context}', context))}$`,
];

type Rule = {
  readonly name: string;
  readonly comment: string;
  readonly severity: 'error';
  readonly from: Record<string, unknown>;
  readonly to: Record<string, unknown>;
};

const publicModuleRules = (): Rule[] =>
  CONTEXT_NAMES.flatMap((context): Rule[] => [
    {
      name: `public-module-of-${context}`,
      comment: `Import ${context} only through its public module: its application/ports, application/contracts and ${context}.module.ts.`,
      severity: 'error',
      from: { path: '^src/', pathNot: [`^src/contexts/${context}/`, ADAPTERS] },
      to: {
        path: `^src/contexts/${context}/`,
        pathNot: publicPaths(context, { adapters: false }),
      },
    },
    {
      name: `public-module-of-${context}-for-adapters`,
      comment: `An adapter or spec may also translate the application/dto and application/errors of ${context}, and nothing else of it.`,
      severity: 'error',
      from: { path: ADAPTERS, pathNot: `^src/contexts/${context}/` },
      to: {
        path: `^src/contexts/${context}/`,
        pathNot: publicPaths(context, { adapters: true }),
      },
    },
  ]);

const directionRules = (): Rule[] =>
  CONTEXT_NAMES.flatMap((context): Rule[] => {
    const reached = reachedFrom(context);
    const forbidden = CONTEXT_NAMES.filter(
      (other) => other !== context && !reached.includes(other),
    );

    return forbidden.length === 0
      ? []
      : [
          {
            name: `upstream-only-${context}`,
            comment: `${context} may depend only on what the context map puts upstream of it: ${reached.join(', ') || 'no other context'}. Subscribe to an integration event or invert the dependency with a port.`,
            severity: 'error',
            from: { path: `^src/contexts/${context}/` },
            to: { path: `^src/contexts/(${forbidden.join('|')})/` },
          },
        ];
  });

const conceptRules = (): Rule[] =>
  Object.entries(CONCEPTS).flatMap(([id, concept]) => {
    if (concept.consumers === 'downstream') {
      return [];
    }

    return concept.publishedAs.flatMap((published, index): Rule[] => {
      if (published.kind === 'read-model' || published.kind === 'http') {
        return [];
      }

      const allowed = [concept.owner, ...consumersOf(concept)];

      return [
        {
          name: `concept-${id}-${index + 1}`,
          comment: `${concept.question} is ${concept.owner}'s to answer; ${published.at} is for ${allowed.join(', ')}. Add a consumer to src/context-map.ts first.`,
          severity: 'error',
          // Only contexts: platform-knows-no-context keeps src/platform and src/shared-kernel off every context,
          // and the composition roots in src/*.ts may import only context modules (oxlint's no-restricted-imports).
          from: {
            path: '^src/contexts/',
            pathNot: `^src/contexts/(${allowed.join('|')})/`,
          },
          to: { path: `^src/${escaped(published.at)}$` },
        },
      ];
    });
  });

const FIXED_RULES: readonly Rule[] = [
  {
    name: 'no-foreign-persistence',
    comment:
      "A context never imports another context's Drizzle schemas or repositories: ask the owner through its port.",
    severity: 'error',
    from: { path: '^src/contexts/([^/]+)/' },
    to: {
      path: '^src/contexts/[^/]+/infrastructure/persistence/',
      pathNot: '^src/contexts/$1/',
    },
  },
  {
    name: 'no-cycle-between-contexts',
    comment: 'No import cycle passes through another context.',
    severity: 'error',
    from: { path: '^src/contexts/([^/]+)/' },
    to: { circular: true, viaSomeNot: '^src/contexts/$1/' },
  },
  {
    name: 'pure-domain',
    comment:
      'The domain layer imports its own domain and the shared kernel domain: no application, infrastructure, presentation, platform or framework.',
    severity: 'error',
    from: {
      path: '^src/contexts/[^/]+/domain/',
      pathNot: '\\.(spec|fake-spec)\\.ts$',
    },
    to: {
      path: [
        '^src/contexts/[^/]+/(application|infrastructure|presentation)/',
        '^src/contexts/[^/]+/[^/]+\\.ts$',
        '^src/platform/',
        '^src/shared-kernel/application/',
        '(^|/)node_modules/(@nestjs|drizzle-orm|pg|ioredis)/',
      ],
    },
  },
  {
    name: 'platform-knows-no-context',
    comment:
      'The platform and the shared kernel are shared by every context and know none of them.',
    severity: 'error',
    from: { path: '^src/(platform|shared-kernel)/' },
    to: { path: '^src/contexts/' },
  },
];

const cruiserConfig = (): string => {
  const config = {
    forbidden: [
      ...publicModuleRules(),
      ...directionRules(),
      ...conceptRules(),
      ...FIXED_RULES,
    ],
    options: {
      doNotFollow: { path: 'node_modules' },
      exclude: { path: '\\.d\\.ts$' },
      tsPreCompilationDeps: true,
      tsConfig: { fileName: 'tsconfig.json' },
      enhancedResolveOptions: { extensions: ['.ts', '.js', '.json'] },
      // A known violation that is gone fails the run, so arch/known-violations.json only shrinks.
      baseline: { staleEntriesSeverity: 'error' },
    },
  };

  return [
    '// Generated by scripts/context-map.ts from src/context-map.ts: run `npm run arch:write`, never edit by hand.',
    '/** @type {import("dependency-cruiser").IConfiguration} */',
    `module.exports = ${JSON.stringify(config, null, 2)};`,
    '',
  ].join('\n');
};

const contextGraph = (): string =>
  execFileSync(
    join(ROOT, 'node_modules', '.bin', 'depcruise'),
    [
      'src',
      '--config',
      CRUISER_CONFIG,
      '--include-only',
      '^src/contexts/',
      '--exclude',
      '(\\.d|\\.spec|\\.fake-spec)\\.ts$',
      '--collapse',
      '^src/contexts/[^/]+',
      '--output-type',
      'mermaid',
    ],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  ).trim();

const cell = (text: string): string => text.replaceAll('|', '\\|');

const mapDoc = (graph: string): string => {
  const contexts = CONTEXT_NAMES.map(
    (context) =>
      `| ${context} | ${cell(CONTEXTS[context].owns)} | ${CONTEXTS[context].upstream.join(', ') || '—'} |`,
  );
  const concepts = Object.entries(CONCEPTS).map(
    ([id, concept]) =>
      `| ${id} | ${cell(concept.question)} | ${concept.owner} | \`${concept.rule.at.replace(/^contexts\//, '')}\` ${concept.rule.symbol} | ${concept.publishedAs.map((each) => `${each.kind} \`${each.at.replace(/^contexts\//, '')}\``).join('<br>')} | ${concept.consumers === 'downstream' ? 'downstream' : concept.consumers.join(', ') || '—'} |`,
  );
  return [
    '# Context map',
    '',
    'Generated from `src/context-map.ts` by `npm run arch:write`. `npm run arch` fails when this file is stale.',
    '',
    '## Contexts',
    '',
    'A context may import another only through its public module: `application/ports/`, `application/contracts/` and `<context>.module.ts`. Infrastructure adapters and specs may also translate its `application/dto/` and `application/errors/`. A context depends only on what is upstream of it, directly or through another upstream context.',
    '',
    '| Context | Owns | Upstream |',
    '|---|---|---|',
    ...contexts,
    '',
    '## Concepts',
    '',
    'Each concept has one owner. Others consume its published answer and never re-derive it.',
    '',
    '| Concept | Question | Owner | Rule | Published as | Consumers |',
    '|---|---|---|---|---|---|',
    ...concepts,
    '',
    'Known re-derivations of owned concepts, the fix queue, are in `arch/known-violations.md`.',
    '',
    '## Dependencies between contexts',
    '',
    'Imports between contexts in `src/contexts`, specs left out (`depcruise --collapse`).',
    '',
    '```mermaid',
    graph,
    '```',
    '',
  ].join('\n');
};

type Tag = { readonly concept: string; readonly tag: string };

type KnownImport = {
  readonly rule: { readonly name: string };
  readonly from: string;
  readonly to: string;
};

const parsedFile = (path: string): unknown =>
  JSON.parse(readFileSync(join(ROOT, path), 'utf8'));

const isTag = (value: unknown): value is Tag =>
  typeof value === 'object' &&
  value !== null &&
  'concept' in value &&
  typeof value.concept === 'string' &&
  'tag' in value &&
  typeof value.tag === 'string' &&
  value.tag.trim() !== '';

const isKnownImport = (value: unknown): value is KnownImport =>
  typeof value === 'object' &&
  value !== null &&
  'from' in value &&
  typeof value.from === 'string' &&
  'to' in value &&
  typeof value.to === 'string' &&
  'rule' in value &&
  typeof value.rule === 'object' &&
  value.rule !== null &&
  'name' in value.rule &&
  typeof value.rule.name === 'string';

const arrayIn = (path: string): unknown[] => {
  const parsed = parsedFile(path);

  return Array.isArray(parsed) ? parsed : [];
};

const importKey = (known: KnownImport): string =>
  `${known.rule.name}: ${known.from} → ${known.to}`;

type Listed = { readonly concept: string; readonly line: string };

// Every known violation of the three checks, tagged and grouped by concept, what lacks a tag, and a tag left without its violation.
const knownViolations = (): { listed: Listed[]; untagged: string[] } => {
  const parsedTags = parsedFile(IMPORT_TAGS);
  const tags = new Map(
    Object.entries(
      typeof parsedTags === 'object' && parsedTags !== null ? parsedTags : {},
    ).flatMap(([key, value]) => (isTag(value) ? [[key, value] as const] : [])),
  );
  const imports = arrayIn(KNOWN_IMPORTS).filter(isKnownImport);
  const sql = arrayIn(KNOWN_SQL).flatMap((entry) =>
    typeof entry === 'object' &&
    entry !== null &&
    'key' in entry &&
    typeof entry.key === 'string' &&
    isTag(entry)
      ? [{ key: entry.key, concept: entry.concept, tag: entry.tag }]
      : [],
  );
  const rederived = Object.entries(CONCEPTS).flatMap(([id, concept]) =>
    concept.rederivedIn.map((each) => ({
      concept: id,
      line: `- re-derivation \`${each.at}\`${each.name === undefined ? '' : ` ${each.name}`}: ${each.how} [${each.tracked}]`,
    })),
  );

  return {
    listed: [
      ...imports.flatMap((known) => {
        const tag = tags.get(importKey(known));

        return tag
          ? [
              {
                concept: tag.concept,
                line: `- import \`${importKey(known)}\`: ${tag.tag}`,
              },
            ]
          : [];
      }),
      ...sql.map((entry) => ({
        concept: entry.concept,
        line: `- raw SQL \`${entry.key}\`: ${entry.tag}`,
      })),
      ...rederived,
    ],
    untagged: [
      ...imports
        .filter((known) => !tags.has(importKey(known)))
        .map(
          (known) =>
            `${importKey(known)} is in ${KNOWN_IMPORTS} without a tag: add "${importKey(known)}": { "concept", "tag" } to ${IMPORT_TAGS}`,
        ),
      ...[...tags.keys()]
        .filter((key) => !imports.some((known) => importKey(known) === key))
        .map(
          (key) =>
            `${key} is tagged in ${IMPORT_TAGS} but not in ${KNOWN_IMPORTS}: remove its tag`,
        ),
    ],
  };
};

const knownReport = (listed: readonly Listed[]): string => {
  const concepts = [...new Set(listed.map((each) => each.concept))].sort();

  return [
    '# Known violations',
    '',
    `Generated by \`npm run arch:write\` from ${KNOWN_IMPORTS} (dependency-cruiser's baseline, tags in ${IMPORT_TAGS}), ${KNOWN_SQL} and the re-derivations in src/context-map.ts. \`npm run arch\` fails on any violation not listed here, and on a listed one that is gone.`,
    '',
    `${listed.length} known, grouped by concept.`,
    '',
    ...concepts.flatMap((concept) => [
      `## ${concept}`,
      '',
      ...listed
        .filter((each) => each.concept === concept)
        .map((each) => each.line),
      '',
    ]),
  ].join('\n');
};

const generated = (path: string, content: string, write: boolean): string[] => {
  const target = join(ROOT, path);

  if (write) {
    writeFileSync(target, content);
    console.log(`wrote ${path}`);

    return [];
  }

  return existsSync(target) && readFileSync(target, 'utf8') === content
    ? []
    : [`${path} is stale: run 'npm run arch:write' in control-plane`];
};

const main = (): void => {
  const write = process.argv.includes('--write');
  const problems = [
    ...mapProblems(),
    ...vocabularyProblems(),
    ...generated(CRUISER_CONFIG, cruiserConfig(), write),
  ];
  const known = knownViolations();
  const all = [
    ...problems,
    ...known.untagged,
    ...generated(KNOWN_REPORT, knownReport(known.listed), write),
    ...generated(MAP_DOC, mapDoc(contextGraph()), write),
  ];

  for (const problem of all) {
    console.error(`context map: ${problem}`);
  }

  if (all.length > 0) {
    process.exit(1);
  }

  console.log(
    `context map: ${CONTEXT_NAMES.length} contexts and ${Object.keys(CONCEPTS).length} concepts agree with the code`,
  );
};

main();
