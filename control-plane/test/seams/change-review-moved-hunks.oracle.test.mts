// Moving pieces of a change out of their layers: out of the part altogether, or into another layer of it.
//
//   layer 2 builds on layer 1; all of layer 1 moves into layer 2  // → one layer, that builds on nothing
//   layer 3 builds on layer 1; a piece of layer 1 moves to layer 2
//   // → refused: layer 3 may need exactly that piece
import {
  withHunksMovedInto,
  withoutHunks,
} from '@change-review/domain/services/cohort-hunks';
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import type { ProposedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const HUNKS = [1, 2, 3, 4] as const;

type Hunk = (typeof HUNKS)[number];

const LAYERS = ['one', 'two', 'three'] as const;

type Layer = (typeof LAYERS)[number];

// What each layer builds on, where both layers are there.
const LINKS = {
  none: [],
  'two on one': [['two', 'one']],
  'three on one': [['three', 'one']],
  'three on two': [['three', 'two']],
  'each on the one before': [
    ['two', 'one'],
    ['three', 'two'],
  ],
  'three on both': [
    ['three', 'one'],
    ['three', 'two'],
  ],
  all: [
    ['two', 'one'],
    ['three', 'one'],
    ['three', 'two'],
  ],
} as const satisfies Record<string, readonly (readonly [Layer, Layer])[]>;

type Links = keyof typeof LINKS;

const LINK_NAMES = [
  'none',
  'two on one',
  'three on one',
  'three on two',
  'each on the one before',
  'three on both',
  'all',
] as const satisfies readonly Links[];

interface History {
  readonly placed: readonly Layer[];
  readonly links: Links;
  readonly moved: readonly Hunk[];
  readonly into: Layer | null;
}

const placements = (hunks: number): (readonly Layer[])[] =>
  hunks === 0
    ? [[]]
    : placements(hunks - 1).flatMap((rest) =>
        LAYERS.map((layer) => [...rest, layer]),
      );

const choices = (hunks: readonly Hunk[]): (readonly Hunk[])[] =>
  hunks.reduce<(readonly Hunk[])[]>(
    (all, hunk) => [...all, ...all.map((each) => [...each, hunk])],
    [[]],
  );

const layersOf = ({ placed }: History): Layer[] =>
  LAYERS.filter((layer) => placed.includes(layer));

const hunksIn = ({ placed }: History, layer: Layer): Hunk[] =>
  HUNKS.filter((hunk) => placed[hunk - 1] === layer);

// As the agent wrote them: the second layer shows its hunks from last to first.
const writtenIn = (history: History, layer: Layer): Hunk[] =>
  layer === 'two' ? hunksIn(history, layer).reverse() : hunksIn(history, layer);

const onOf = (history: History, layer: Layer): Layer[] => {
  const links: readonly (readonly [Layer, Layer])[] = LINKS[history.links];

  return links.flatMap(([from, to]) =>
    from === layer && layersOf(history).includes(to) ? [to] : [],
  );
};

// Every layer asks about all the hunks shown up to it, and about the last hunk of all, shown yet or not.
const cited = (history: History, layer: Layer) => {
  const layers = layersOf(history);

  return {
    'so far': HUNKS.filter((hunk) =>
      layers
        .slice(0, layers.indexOf(layer) + 1)
        .some((each) => hunksIn(history, each).includes(hunk)),
    ),
    'the last': layers
      .slice(-1)
      .flatMap((each) => hunksIn(history, each).slice(-1)),
  };
};

const MOST_QUESTIONS = 2;

const ABOUT = ['so far', 'the last'] as const;

const cohortOf = (history: History): ProposedCohort => {
  const layers = layersOf(history);

  return {
    kind: 'change',
    title: 'A cohort',
    intent: 'It does one thing.',
    layers: layers.map((layer) => ({
      title: layer,
      summary: `Layer ${layer}.`,
      dependsOn: onOf(history, layer).map((each) => ({
        layer: layers.indexOf(each) + 1,
        because: [`${layer} uses ${each}`],
      })),
      hunks: writtenIn(history, layer).map((hunk) => ({
        hunk: HunkId.at(hunk),
      })),
      notes: [],
      questions: ABOUT.map((about) => ({
        question: `${layer}: ${about}`,
        answer: 'This.',
        hunks: cited(history, layer)[about].map((hunk) => HunkId.at(hunk)),
      })),
    })),
  };
};

const DIFF = Diff.of([
  {
    path: 'src/invite.ts',
    previousPath: null,
    status: 'modified',
    binary: false,
    hunks: HUNKS.map((hunk) => ({
      id: HunkId.at(hunk),
      oldStart: hunk * 10,
      oldLines: 1,
      newStart: hunk * 10,
      newLines: 1,
      patch: `@@ -${hunk}0 +${hunk}0 @@\n-before\n+after`,
    })),
  },
]);

// The order of the hunks counts where some are taken out. Where code goes into another layer, only which ones it shows.
const told = (cohort: ProposedCohort | null, inOrder: boolean) =>
  cohort &&
  cohort.layers.map((layer) => ({
    title: layer.title,
    hunks: inOrder
      ? layer.hunks.map((each) => String(each.hunk))
      : layer.hunks.map((each) => String(each.hunk)).sort(),
    on: layer.dependsOn
      .map((each) => cohort.layers[each.layer - 1]?.title ?? null)
      .sort(),
    asks: layer.questions
      .map((each) => `${each.question} ${each.hunks.map(String).join()}`)
      .sort(),
  }));

const ids = (hunks: readonly Hunk[]): string[] =>
  hunks.map((hunk) => String(HunkId.at(hunk))).sort();

const owed = (history: History) => {
  const { moved, into } = history;
  const layers = layersOf(history);
  const leaves = (hunk: Hunk) => moved.includes(hunk);
  const after = (layer: Layer): Hunk[] =>
    HUNKS.filter((hunk) =>
      into !== null && leaves(hunk)
        ? layer === into
        : !leaves(hunk) && hunksIn(history, layer).includes(hunk),
    );
  const left = layers.filter((layer) => after(layer).length > 0);

  if (into === null) {
    return left.length === 0
      ? null
      : left.map((layer) => ({
          title: layer,
          hunks: writtenIn(history, layer)
            .filter((hunk) => !leaves(hunk))
            .map((hunk) => String(HunkId.at(hunk))),
          on: onOf(history, layer)
            .filter((each) => left.includes(each))
            .sort(),
          asks: ABOUT.flatMap((about) => {
            const cites = cited(history, layer)[about].filter(
              (hunk) => !leaves(hunk),
            );

            return cites.length === 0
              ? []
              : [
                  `${layer}: ${about} ${cites.map((hunk) => HunkId.at(hunk)).join()}`,
                ];
          }).sort(),
        }));
  }

  const place = (layer: Layer) => LAYERS.indexOf(layer);
  const arrives = (hunk: Hunk) =>
    leaves(hunk) && !hunksIn(history, into).includes(hunk);
  const shares = layers.filter(
    (layer) =>
      layer !== into &&
      left.includes(layer) &&
      hunksIn(history, layer).some(leaves),
  );

  // Which hunk of a layer another one depends on isn't known, so nothing may depend on a layer that keeps some of its hunks, and
  // the hunks it gives mustn't depend on a layer that comes after their new place.
  if (
    shares.some(
      (layer) =>
        layers.some((each) => onOf(history, each).includes(layer)) ||
        onOf(history, layer).some((each) => place(each) > place(into)),
    )
  ) {
    return null;
  }

  // A layer that gave all its hunks is now part of the one that got it.
  const now = (layer: Layer): Layer => (left.includes(layer) ? layer : into);
  const links = layers.flatMap((layer) =>
    onOf(history, layer).map((each): [Layer, Layer] => [now(layer), now(each)]),
  );

  if (links.some(([from, to]) => place(to) > place(from))) {
    return null;
  }

  const shownAt = (layer: Layer, hunks: readonly Hunk[]) =>
    hunks.every((hunk) =>
      left
        .filter((each) => place(each) <= place(layer))
        .some((each) => after(each).includes(hunk)),
    );
  const questions = layers.flatMap((layer) =>
    ABOUT.map((about) => {
      const cites = cited(history, layer)[about];

      return {
        text: `${layer}: ${about} ${cites.map((hunk) => HunkId.at(hunk)).join()}`,
        cites,
        from: layer,
        wasShown: cites.every((hunk) =>
          cited(history, layer)['so far'].includes(hunk),
        ),
        goes:
          layer !== into &&
          (!left.includes(layer) ||
            (place(layer) < place(into) && cites.some(arrives))),
      };
    }),
  );
  const asked = new Map(
    left.map((layer) => [
      layer,
      questions
        .filter((each) => each.from === layer && !each.goes)
        .map((each) => each.text),
    ]),
  );

  // Each goes to the first layer that shows all it cites and has room, else to where the hunks went.
  for (const { text, cites } of questions.filter(
    (each) => each.goes && each.wasShown,
  )) {
    const to = left.find(
      (each) =>
        place(each) >= place(into) &&
        shownAt(each, cites) &&
        (asked.get(each)?.length ?? 0) < MOST_QUESTIONS,
    );

    asked.get(to ?? into)?.push(text);
  }

  return left.map((layer) => ({
    title: layer,
    hunks: ids(after(layer)),
    on: [
      ...new Set(
        links.flatMap(([from, to]) =>
          from === layer && to !== layer ? [to] : [],
        ),
      ),
    ].sort(),
    asks: [...(asked.get(layer) ?? [])].sort(),
  }));
};

oracleProperty({
  id: 'change-review-moved-hunks',
  law: {
    statement:
      'Hunks taken out leave the rest in their layers and in their order. A layer left without hunks goes, and so do the dependencies on it and the citations of the hunks that left. Hunks moved into another layer take along what their emptied layer depends on, the dependencies on that layer, and the questions about them, to the first layer that shows all they cite and has room, else to the layer the hunks went to. A move is refused when a layer would come before one it may depend on.',
    authority:
      "cohort-hunks.spec.ts, from 'takes hunks out with their notes and the citations of them' to 'shows no question that was hidden before the move'. The unit tests it replaces: 'withoutHunks under any cohort and any hunks taken out' and 'withHunksMovedInto under any cohort, hunks and target layer'.",
    limits:
      'Four hunks of one file, in up to three layers. Where moved hunks stand in their new layer is not said. The layer they go to is always full of questions of its own. Notes, summaries and moves that know which symbols the code defines are in cohort-hunks.spec.ts.',
  },
  owns: [
    'src/contexts/change-review/domain/services/cohort-hunks.ts#withoutHunks',
    'src/contexts/change-review/domain/services/cohort-hunks.ts#withHunksMovedInto',
    'src/contexts/change-review/domain/services/cohort-hunks.ts#layerWithout',
    'src/contexts/change-review/domain/services/cohort-hunks.ts#renumbered',
    'src/contexts/change-review/domain/services/cohort-hunks.ts#renumberedDependencies',
  ],
  histories: placements(HUNKS.length).flatMap((placed) => {
    const layers = LAYERS.filter((layer) => placed.includes(layer));

    return LINK_NAMES.filter(
      (links) =>
        links === 'none' ||
        LINKS[links].every((link) =>
          link.every((each) => layers.includes(each)),
        ),
    ).flatMap((links) =>
      choices(HUNKS).flatMap((moved) =>
        [null, ...(moved.length === 0 ? [] : layers)].map((into) => ({
          placed,
          links,
          moved,
          into,
        })),
      ),
    );
  }),
  label: ({ placed, links, moved, into }) =>
    `in ${placed.join(' ')}, ${links}; ${moved.join(' and ') || 'nothing'} ${into ? `to ${into}` : 'out'}`,
  resolve: (history: History) => history,
  model: owed,
  driver: noting((history, observe) => {
    const { moved, into } = history;
    const cohort = cohortOf(history);
    const target = into === null ? null : layersOf(history).indexOf(into);
    const without = (hunks: readonly Hunk[], from: ProposedCohort | null) =>
      from &&
      withoutHunks(
        DIFF,
        from,
        hunks.map((hunk) => HunkId.at(hunk)),
      );
    const changed = (hunks: readonly Hunk[]) =>
      target === null
        ? without(hunks, cohort)
        : withHunksMovedInto(
            DIFF,
            cohort,
            hunks.map((hunk) => HunkId.at(hunk)),
            target,
          );

    observe('cohort', told(changed(moved), into === null));
    observe(
      'named in another order',
      told(changed([...moved].reverse()), into === null),
    );
    observe(
      'in two steps',
      told(
        target === null
          ? without(moved.slice(1), without(moved.slice(0, 1), cohort))
          : changed(moved),
        into === null,
      ),
    );
  }),
  check: (_history, observations, expected): Verdict => {
    const cohort = (checkpoint: string) =>
      differs(
        checkpoint,
        'hunks take along what depends on them',
        seen(observations, checkpoint),
        expected,
      );

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      cohort('cohort') ??
      cohort('named in another order') ??
      cohort('in two steps') ??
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
      name: 'the cohort is empty',
      law: 'hunks take along what depends on them',
      history: { enumerated: 0 },
      corrupt: saying('cohort', []),
    },
  ],
});
