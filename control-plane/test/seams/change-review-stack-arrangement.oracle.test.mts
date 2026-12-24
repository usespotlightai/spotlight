// The stack that Spotlight makes of the one the agent proposed: what needs no review goes to a part of its own, at the end.
//
//   one layer changes invite.ts and the lockfile
//   // → the layer keeps invite.ts, and the lockfile comes last, by itself
import { arranged } from '@change-review/domain/services/arrange-stack';
import type { DiffFacts } from '@change-review/domain/services/diff-facts';
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import type { ProposedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const HUNKS = [1, 2, 3, 4] as const;

type Hunk = (typeof HUNKS)[number];

// The first two hunks change one file, the others a file each.
const FILE_OF = { 1: 0, 2: 0, 3: 1, 4: 2 } as const satisfies Record<
  Hunk,
  number
>;

const KINDS = {
  source: { fileClass: 'source', renamed: false, named: null },
  lockfile: { fileClass: 'lockfile', renamed: false, named: 'lockfiles' },
  renamed: { fileClass: 'source', renamed: true, named: 'renamed files' },
  layout: { fileClass: 'source', renamed: false, named: 'formatting' },
} as const;

type Kind = keyof typeof KINDS;

const FILES = [
  ['source', 'source', 'source'],
  ['source', 'source', 'lockfile'],
  ['source', 'lockfile', 'renamed'],
  ['lockfile', 'source', 'source'],
  ['renamed', 'source', 'layout'],
  ['lockfile', 'renamed', 'layout'],
] as const satisfies readonly (readonly Kind[])[];

// The layers of the first cohort, then the one of the second.
const LAYERS = ['a1', 'a2', 'a3', 'b1'] as const;

type Layer = (typeof LAYERS)[number];

interface History {
  readonly kinds: (typeof FILES)[number];
  readonly placed: readonly Layer[];
}

const placements = (hunks: number): (readonly Layer[])[] =>
  hunks === 0
    ? [[]]
    : placements(hunks - 1).flatMap((rest) =>
        LAYERS.map((layer) => [...rest, layer]),
      );

const kindOf = ({ kinds }: History, hunk: Hunk): Kind => kinds[FILE_OF[hunk]];

const proposedLayers = ({ placed }: History): Layer[] =>
  LAYERS.filter((layer) => placed.includes(layer));

const hunksIn = ({ placed }: History, layer: Layer): Hunk[] =>
  HUNKS.filter((hunk) => placed[hunk - 1] === layer);

// Every layer builds on all the layers before it in its cohort.
const before = (history: History, layer: Layer): Layer[] =>
  proposedLayers(history).filter(
    (each) => each.startsWith(layer.charAt(0)) && each < layer,
  );

const proposalOf = (history: History): ProposedCohort[] =>
  ['a', 'b'].flatMap((cohort) => {
    const layers = proposedLayers(history).filter((each) =>
      each.startsWith(cohort),
    );

    return layers.length === 0
      ? []
      : [
          {
            kind: 'change',
            title: cohort,
            intent: 'It does one thing.',
            layers: layers.map((layer) => ({
              title: layer,
              summary: 'It changes things.',
              dependsOn: before(history, layer).map((each) => ({
                layer: layers.indexOf(each) + 1,
                because: [each],
              })),
              hunks: hunksIn(history, layer).map((hunk) => ({
                hunk: HunkId.at(hunk),
              })),
              notes: [
                ...new Set(
                  hunksIn(history, layer).map((hunk) => FILE_OF[hunk]),
                ),
              ].map((file) => ({ path: `src/file_${file}.ts`, note: layer })),
              questions: [
                {
                  question: `What does ${layer} show?`,
                  answer: 'This.',
                  hunks: [...before(history, layer), layer].flatMap((each) =>
                    hunksIn(history, each).map((hunk) => HunkId.at(hunk)),
                  ),
                },
              ],
            })),
          },
        ];
  });

const DIFF = Diff.of(
  [[1, 2], [3], [4]].map((hunks, file) => ({
    path: `src/file_${file}.ts`,
    previousPath: null,
    status: 'modified',
    binary: false,
    hunks: hunks.map((hunk) => ({
      id: HunkId.at(hunk),
      oldStart: hunk,
      oldLines: 1,
      newStart: hunk,
      newLines: 1,
      patch: `@@ -${hunk} +${hunk} @@\n-before\n+after`,
    })),
  })),
);

const factsOf = (history: History, hunks: readonly Hunk[]): DiffFacts => ({
  hunks: hunks.map((hunk) => {
    const kind = kindOf(history, hunk);

    return {
      hunk: HunkId.at(hunk),
      path: `src/file_${FILE_OF[hunk]}.ts`,
      fileClass: KINDS[kind].fileClass,
      incidental: kind !== 'source',
      renamed: KINDS[kind].renamed,
      moved: false,
      linkable: kind === 'source',
      defines: [],
      outside: [],
    };
  }),
  links: [],
  imports: [],
});

const told = (cohorts: readonly ProposedCohort[]) =>
  cohorts.map((cohort) => ({
    kind: cohort.kind,
    title: cohort.kind === 'incidental' ? null : cohort.title,
    layers: cohort.layers.map((layer) => ({
      title: cohort.kind === 'incidental' ? null : layer.title,
      hunks: layer.hunks.map((each) => String(each.hunk)),
      on: layer.dependsOn.map((each) => [
        cohort.layers[each.layer - 1]?.title,
        ...each.because,
      ]),
      notes: layer.notes.map((each) => each.path),
      cites: layer.questions.map((each) => each.hunks.map(String)),
    })),
  }));

const ids = (hunks: readonly Hunk[]): string[] =>
  hunks.map((hunk) => String(HunkId.at(hunk)));

// In words: "a", "a and b", "a, b and c".
const listed = (words: readonly string[]): string =>
  words.join(', ').replace(/, (?=[^,]*$)/, ' and ');

oracleProperty({
  id: 'change-review-stack-arrangement',
  law: {
    statement:
      'The incidental hunks go to one cohort of their own, the last, in the order of the diff and named after its kinds. Every other hunk stays where the agent put it. A layer left without hunks goes, and so do the dependencies on it, and the notes and citations of the hunks that left.',
    authority:
      "arrange-stack.spec.ts: 'puts incidental hunks in a cohort of their own, last', 'takes incidental changes back out of the proposal, renumbering what depends on what', 'drops the notes on files whose hunks are incidental' and 'keeps a question only with the cited hunks that stay in the cohort'. The unit test it replaces: 'arranged under any proposal and any incidental hunks'.",
    limits:
      'Four hunks of three files, in proposals that Spotlight accepts. What it leaves for the checks to refuse is in arrange-stack.spec.ts.',
  },
  owns: [
    'src/contexts/change-review/domain/services/arrange-stack.ts#arranged',
  ],
  histories: FILES.flatMap((kinds) =>
    placements(HUNKS.length).map((placed) => ({ kinds, placed })),
  ),
  label: ({ kinds, placed }) => `${kinds.join(', ')}; ${placed.join(' ')}`,
  resolve: (history: History) => history,
  model: (history) => {
    const stays = (hunk: Hunk) => kindOf(history, hunk) === 'source';
    const left = (layer: Layer) => hunksIn(history, layer).filter(stays);
    const kept = proposedLayers(history).filter(
      (layer) => left(layer).length > 0,
    );
    const last = HUNKS.filter((hunk) => !stays(hunk));
    const names = [
      ...new Set(
        last.map((hunk) => String(KINDS[kindOf(history, hunk)].named)),
      ),
    ];

    return {
      cohorts: [
        ...['a', 'b'].flatMap((cohort) => {
          const layers = kept.filter((layer) => layer.startsWith(cohort));

          return layers.length === 0
            ? []
            : [
                {
                  kind: 'change',
                  title: cohort,
                  layers: layers.map((layer) => ({
                    title: layer,
                    hunks: ids(left(layer)),
                    on: before(history, layer)
                      .filter((each) => kept.includes(each))
                      .map((each) => [each, each]),
                    notes: [
                      ...new Set(left(layer).map((hunk) => FILE_OF[hunk])),
                    ].map((file) => `src/file_${file}.ts`),
                    cites: [
                      ids([...before(history, layer), layer].flatMap(left)),
                    ],
                  })),
                },
              ];
        }),
        ...(last.length === 0
          ? []
          : [
              {
                kind: 'incidental',
                title: null,
                layers: [
                  {
                    title: null,
                    hunks: ids(last),
                    on: [],
                    notes: [],
                    cites: [],
                  },
                ],
              },
            ]),
      ],
      title: last.length === 0 ? null : `Update ${listed(names)}`,
    };
  },
  driver: noting((history, observe) => {
    const facts = factsOf(history, HUNKS);
    const once = arranged(DIFF, facts, proposalOf(history));

    observe('stack', told(once));
    observe('arranged again', told(arranged(DIFF, facts, once)));
    observe(
      'facts in another order',
      told(
        arranged(
          DIFF,
          factsOf(history, [...HUNKS].reverse()),
          proposalOf(history),
        ),
      ),
    );
    observe(
      'title',
      once.find((each) => each.kind === 'incidental')?.title ?? null,
    );
  }),
  check: (_history, observations, expected): Verdict => {
    const stack = (checkpoint: string) =>
      differs(
        checkpoint,
        'only the incidental moves',
        seen(observations, checkpoint),
        expected.cohorts,
      );
    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      stack('stack') ??
      stack('arranged again') ??
      stack('facts in another order') ??
      differs(
        'title',
        'named after its kinds',
        seen(observations, 'title'),
        expected.title,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the stack is empty',
      law: 'only the incidental moves',
      history: { enumerated: 0 },
      corrupt: saying('stack', []),
    },
    {
      name: 'it has another name',
      law: 'named after its kinds',
      history: { enumerated: 0 },
      corrupt: saying('title', 'Update things'),
    },
  ],
});
