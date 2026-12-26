// The layers of a part whose code uses what a later layer brings, put so that a reader meets everything before its use.
//
//   the first layer uses what the second defines    // → the second comes first
//   two layers use each other    // → as few hunks as possible change their layer
//   no layer may go, and none can be put in order    // → the layers stay, for the next draft
import type {
  DiffFacts,
  HunkLink,
} from '@change-review/domain/services/diff-facts';
import { withLayersInOrder } from '@change-review/domain/services/layer-order';
import { stackPartsOf } from '@change-review/domain/services/stack-part';
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import type { ProposedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const HUNKS = [1, 2, 3, 4] as const;

type Hunk = (typeof HUNKS)[number];

const LAYERS = [0, 1, 2] as const;

type Layer = (typeof LAYERS)[number];

interface Use {
  readonly user: Hunk;
  readonly used: Hunk;
}

interface History {
  // The layer of each hunk.
  readonly placed: readonly Layer[];
  readonly uses: readonly Use[];
  readonly mayGo: number;
}

const placements = (hunks: number): (readonly Layer[])[] =>
  hunks === 0
    ? [[]]
    : placements(hunks - 1).flatMap((rest) =>
        LAYERS.map((layer) => [...rest, layer]),
      );

const layersIn = (placed: readonly Layer[]): number => Math.max(...placed) + 1;

const PLACED = placements(HUNKS.length).filter((placed) =>
  LAYERS.slice(0, layersIn(placed)).every((layer) => placed.includes(layer)),
);

const EVERY_USE = HUNKS.flatMap((user) =>
  HUNKS.filter((used) => used !== user).map((used): Use => ({ user, used })),
);

const USES: readonly (readonly Use[])[] = [
  [],
  ...EVERY_USE.map((each) => [each]),
  ...EVERY_USE.flatMap((one, at) =>
    EVERY_USE.slice(at + 1).map((other) => [one, other]),
  ),
];

const HISTORIES = PLACED.flatMap((placed) =>
  USES.flatMap((uses) =>
    Array.from({ length: layersIn(placed) }, (_, mayGo): History => ({
      placed,
      uses,
      mayGo,
    })),
  ),
);

type Layout = readonly (readonly Hunk[])[];

const layoutOf = ({ placed }: History): Layout =>
  LAYERS.slice(0, layersIn(placed)).map((layer) =>
    HUNKS.filter((hunk) => placed[hunk - 1] === layer),
  );

const isInOrder = (layout: Layout, uses: readonly Use[]): boolean => {
  const at = (hunk: Hunk) => layout.findIndex((each) => each.includes(hunk));

  return uses.every(({ user, used }) => at(used) <= at(user));
};

// Every order of the layers, those that keep the first ones first before the others.
const ordersOf = (layout: Layout): readonly Layout[] =>
  layout.length === 0
    ? [[]]
    : layout.flatMap((first) =>
        ordersOf(layout.filter((each) => each !== first)).map((rest) => [
          first,
          ...rest,
        ]),
      );

// Whether the hunks can be put into order with so many layers left. Hunks of one layer that neither use nor are used stay together: parting them would only make up for a layer that goes.
const canBeOrdered = ({ placed, uses, mayGo }: History): boolean => {
  const layerOf = (hunk: Hunk) => placed[hunk - 1];
  const apart = HUNKS.filter((hunk) =>
    uses.every(({ user, used }) => user !== hunk && used !== hunk),
  );

  return PLACED.some(
    (other) =>
      layersIn(other) >= layersIn(placed) - mayGo &&
      isInOrder(layoutOf({ placed: other, uses, mayGo }), uses) &&
      apart.every((one) =>
        apart.every(
          (two) =>
            layerOf(one) !== layerOf(two) || other[one - 1] === other[two - 1],
        ),
      ),
  );
};

// The first hunk changes one line, the second two, and so on, so it matters which of them moves.
const linesOf = (hunk: Hunk): number => hunk;

// How far lines went, in layers, at the least: layers that are gone leave their place empty.
const distanceOf = (layout: Layout, placed: readonly Layer[]): number =>
  Math.min(
    ...placements(layout.length)
      .filter((levels) =>
        levels.every((level, at) => at === 0 || level >= (levels[at - 1] ?? 0)),
      )
      .map((levels) =>
        layout
          .flatMap((hunks, at) =>
            hunks.map(
              (hunk) =>
                linesOf(hunk) *
                Math.abs((levels[at] ?? 0) - (placed[hunk - 1] ?? 0)),
            ),
          )
          .reduce((sum, each) => sum + each, 0),
      ),
  );

const leastDistance = ({ placed, uses }: History): number =>
  Math.min(
    ...placements(HUNKS.length)
      .filter((other) =>
        uses.every(
          ({ user, used }) => (other[used - 1] ?? 0) <= (other[user - 1] ?? 0),
        ),
      )
      .map((other) =>
        HUNKS.map(
          (hunk) =>
            linesOf(hunk) *
            Math.abs((other[hunk - 1] ?? 0) - (placed[hunk - 1] ?? 0)),
        ).reduce((sum, each) => sum + each, 0),
      ),
  );

const DIFF = Diff.of(
  HUNKS.map((hunk) => ({
    path: `src/${hunk}.ts`,
    previousPath: null,
    status: 'modified',
    binary: false,
    hunks: [
      {
        id: HunkId.at(hunk),
        oldStart: 1,
        oldLines: 0,
        newStart: 1,
        newLines: linesOf(hunk),
        patch: `@@ -1,0 +1,${linesOf(hunk)} @@${'\n+after'.repeat(linesOf(hunk))}`,
      },
    ],
  })),
);

const factsOf = (uses: readonly Use[]): DiffFacts => ({
  hunks: HUNKS.map((hunk) => ({
    hunk: HunkId.at(hunk),
    path: `src/${hunk}.ts`,
    fileClass: 'source',
    incidental: false,
    renamed: false,
    moved: false,
    linkable: true,
    defines: [],
    outside: [],
  })),
  links: uses.map(({ user, used }): HunkLink => ({
    kind: 'uses',
    from: HunkId.at(user),
    to: HunkId.at(used),
    because: ['Invite'],
  })),
  imports: [],
});

const cohortOf = (history: History): ProposedCohort => ({
  kind: 'change',
  title: 'Invitations',
  intent: 'Invite people',
  joinedBecause: 'One feature',
  layers: layoutOf(history).map((hunks) => ({
    title: `Layer of ${hunks.join(', ')}`,
    summary: `It changes ${hunks.join(', ')}.`,
    dependsOn: [],
    hunks: hunks.map((hunk) => ({ hunk: HunkId.at(hunk) })),
    notes: hunks.map((hunk) => ({
      path: `src/${hunk}.ts`,
      note: `Note ${hunk}`,
    })),
    questions: [
      {
        question: `What do ${hunks.join(', ')} do?`,
        answer: 'This.',
        hunks: hunks.map((hunk) => HunkId.at(hunk)),
      },
    ],
  })),
});

const same = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

// Two layers that use each other, and one of them may go.
const USING_EACH_OTHER = HISTORIES.findIndex(
  ({ placed, uses, mayGo }) =>
    mayGo === layersIn(placed) - 1 &&
    uses.length === 2 &&
    uses.every(
      ({ user, used }) =>
        placed[user - 1] !== placed[used - 1] &&
        uses.some((each) => each.user === used && each.used === user),
    ),
);

oracleProperty({
  id: 'change-review-layer-order',
  law: {
    statement:
      'Layers in which every change comes with or after what it uses stay as they are. When only the layers stand in the wrong order, they are put in order whole, each as early as it may stand. When layers use each other, hunks change their layer until all are in order, with as few lines moved as can be when any layer may go, and no more layers go than may go; when that cannot be, the layers stay. Hunks of one layer that have no part in this are not parted to make up for a layer that goes. Every hunk is in one layer, with the note on its file, the summary of a layer that goes stays, and no question is lost: each stands where all it asks about was shown.',
    authority:
      "layer-order.spec.ts: 'puts a layer after the layer of the code it uses', 'pulls what a hunk uses back into its layer when the layers depend on each other' and 'empties no more layers than it may'.",
    limits:
      'Four hunks of one to four lines in up to three layers, with up to two uses among them. Which hunks change their layer when not every layer may go is checked nowhere, only that the result is in order. In layer-order.spec.ts are tests, moved code, removals and what the agent says a layer depends on. The size of a layer is in the specs of nearest-levels.',
  },
  owns: [
    'src/contexts/change-review/domain/services/layer-order.ts#withLayersInOrder',
  ],
  histories: HISTORIES,
  label: ({ uses, mayGo, ...history }) =>
    [
      layoutOf({ ...history, uses, mayGo })
        .map((hunks) => hunks.join('+'))
        .join(' | '),
      uses.map(({ user, used }) => `${user} uses ${used}`).join(' and ') ||
        'no uses',
      `${mayGo} may go`,
    ].join(', '),
  model: (history) => {
    const layout = layoutOf(history);
    const { uses } = history;
    const whole = isInOrder(layout, uses)
      ? layout
      : (ordersOf(layout).find((each) => isInOrder(each, uses)) ?? null);

    return {
      whole,
      stays: whole ? same(whole, layout) : !canBeOrdered(history),
      // Any layer but one may go, so nothing keeps the hunks from their nearest places.
      distance:
        whole === null && history.mayGo === layout.length - 1
          ? leastDistance(history)
          : null,
    };
  },
  driver: noting((history, observe) => {
    const proposed = cohortOf(history);
    const { cohort, layerBudget } = withLayersInOrder(
      stackPartsOf(DIFF, factsOf(history.uses)),
      proposed,
      history.mayGo,
    );
    const layout: Layout = cohort.layers.map((each) =>
      each.hunks.flatMap(({ hunk }) =>
        HUNKS.filter((one) => HunkId.at(one) === hunk),
      ),
    );
    const shown = (at: number) => layout.slice(0, at + 1).flat();

    observe('layout', layout);
    observe('stays', cohort === proposed);
    observe('in order', isInOrder(layout, history.uses));
    observe('distance', distanceOf(layout, history.placed));
    observe(
      'summaries',
      proposed.layers
        .map(({ summary }) => summary)
        .filter(
          (summary) =>
            !cohort.layers.some((each) => each.summary.includes(summary)),
        ),
    );
    observe('gone', {
      withinWhatMay:
        proposed.layers.length - cohort.layers.length <= history.mayGo,
      counted:
        history.mayGo - layerBudget ===
        proposed.layers.length - cohort.layers.length,
    });
    observe('whole', {
      hunks: layout.flat().sort((a, b) => a - b),
      notes: cohort.layers.every((each, at) =>
        same(
          each.notes.map(({ path, note }) => `${path} ${note}`).sort(),
          (layout[at] ?? [])
            .map((hunk) => `src/${hunk}.ts Note ${hunk}`)
            .sort(),
        ),
      ),
      questions: cohort.layers
        .flatMap((each, at) =>
          each.questions
            .filter(({ hunks }) =>
              hunks.every((id) =>
                shown(at).some((hunk) => HunkId.at(hunk) === id),
              ),
            )
            .map(({ question }) => question),
        )
        .sort(),
    });
  }),
  check: (history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'stays',
      'the layers stay only when in order, or beyond help',
      seen(observations, 'stays'),
      expected.stays,
    ) ??
    differs(
      'in order',
      'each change comes with or after what it uses',
      seen(observations, 'in order'),
      expected.whole !== null || !expected.stays,
    ) ??
    differs(
      'layout',
      'layers that can stay whole do',
      seen(observations, 'layout'),
      expected.whole ?? seen(observations, 'layout'),
    ) ??
    differs(
      'distance',
      'no more lines move than must',
      seen(observations, 'distance'),
      expected.distance ?? seen(observations, 'distance'),
    ) ??
    differs(
      'summaries',
      'the summary of a layer that goes stays',
      seen(observations, 'summaries'),
      [],
    ) ??
    differs(
      'gone',
      'no more layers go than may go',
      seen(observations, 'gone'),
      { withinWhatMay: true, counted: true },
    ) ??
    differs(
      'whole',
      'no hunk, note or question is lost',
      seen(observations, 'whole'),
      {
        hunks: [...HUNKS],
        notes: true,
        questions: layoutOf(history)
          .map((hunks) => `What do ${hunks.join(', ')} do?`)
          .sort(),
      },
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
      name: 'layers in order are changed',
      law: 'the layers stay only when in order, or beyond help',
      history: { enumerated: 0 },
      corrupt: saying('stays', false),
    },
    {
      name: 'a use comes first',
      law: 'each change comes with or after what it uses',
      history: { enumerated: 0 },
      corrupt: saying('in order', false),
    },
    {
      name: 'layers are joined',
      law: 'layers that can stay whole do',
      history: { enumerated: 0 },
      corrupt: saying('layout', [[1], [2, 3, 4]]),
    },
    {
      name: 'a hunk goes too far',
      law: 'no more lines move than must',
      history: { enumerated: USING_EACH_OTHER },
      corrupt: saying('distance', 99),
    },
    {
      name: 'a summary is lost',
      law: 'the summary of a layer that goes stays',
      history: { enumerated: 0 },
      corrupt: saying('summaries', ['It changes 1.']),
    },
    {
      name: 'too many go',
      law: 'no more layers go than may go',
      history: { enumerated: 0 },
      corrupt: saying('gone', { withinWhatMay: false, counted: true }),
    },
    {
      name: 'a hunk is lost',
      law: 'no hunk, note or question is lost',
      history: { enumerated: 0 },
      corrupt: saying('whole', {
        hunks: [1, 2, 3],
        notes: true,
        questions: [],
      }),
    },
  ],
});
