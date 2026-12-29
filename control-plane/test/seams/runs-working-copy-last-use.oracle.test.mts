// Runs that shared a working copy, and which of them had it last.
//
//   one ran until 10:00, one began at 9:30 and still runs  // → the first, as only it is known to have used it at 10:00
//   one never started                                      // → it had no working copy
import {
  lastUseOf,
  type WorkingCopyUse,
} from '@runs/domain/services/working-copy-last-use';
import { itemAt } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// Minutes: when it was made, began and ended.
type Use = readonly [number, number | null, number | null];

const USES: readonly Use[] = [
  [0, 1, null],
  [0, null, null],
  [0, null, 2],
  [0, 1, 2],
  [0, 2, null],
  [0, 1, 3],
  [1, 2, null],
  [1, 2, 3],
  [1, 3, 3],
];

type History = readonly Use[];

const histories: readonly History[] = [
  ...USES.flatMap((one) => [
    [one],
    ...USES.flatMap((two) => [
      [one, two],
      ...USES.map((three) => [one, two, three]),
    ]),
  ]),
  [],
];

const START = Date.parse('2026-12-01T09:00:00.000Z');

const at = (minutes: number): Date => new Date(START + minutes * 60_000);

// Each has its number for an id, so that of two alike the higher one is the later.
const idOf = (index: number): string => `run_${index + 1}`;

oracleProperty({
  id: 'runs-working-copy-last-use',
  law: {
    statement:
      'The last use of a working copy is that of the run which ended last, or began last if it has not ended. A run that never started used none. Of two at the same moment it is the one made later, and then the one with the higher id, in whatever order they come.',
    authority:
      "The code's own: working-copy-last-use.ts, and working-copy-last-use.spec.ts.",
    limits:
      'Up to three runs at four moments. Which runs share a working copy is the database’s to say.',
  },
  owns: [
    'src/contexts/runs/domain/services/working-copy-last-use.ts#lastUseOf',
  ],
  histories,
  label: (uses) =>
    uses
      .map(
        ([made, began, ended]) =>
          `made ${made}, began ${began ?? 'never'}, ended ${ended ?? 'not yet'}`,
      )
      .join('; ') || 'nobody',
  resolve: (uses) => uses,
  model: (uses) => {
    const ranked = uses
      .flatMap(([made, began, ended], index) =>
        began === null ? [] : [{ index, rank: [ended ?? began, made, index] }],
      )
      .sort((one, other) => {
        const by = one.rank.findIndex((each, nth) => each !== other.rank[nth]);

        return (other.rank[by] ?? 0) - (one.rank[by] ?? 0);
      });

    return (
      itemAt(
        ranked.map(({ index }) => idOf(index)),
        0,
      ) ?? null
    );
  },
  driver: noting((uses: History, observe) => {
    const all = uses.map(([made, began, ended], index): WorkingCopyUse => ({
      id: idOf(index),
      createdAt: at(made),
      startedAt: began === null ? null : at(began),
      endedAt: ended === null ? null : at(ended),
    }));

    observe('outcome', lastUseOf(all)?.id ?? null);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'the last to use it',
      seen(observations, 'outcome'),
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
      name: 'nothing is said',
      law: 'the last to use it',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
