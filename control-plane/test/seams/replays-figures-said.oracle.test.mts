// Whether a sentence that sets a share against its bar shows the share on the side of the bar where it is.
//
//   the judge agreed with itself on 35 of 44 runs, 80% needed  // → 79.5% against 80%, not 80% against 80%
import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import {
  discordanceSaid,
  judgeUnstableFigures,
} from '@replays/application/rendering/skip-advice';
import { itemAt } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const JUDGE_BAR = 0.8;

type Said =
  | 'how often two replays disagree'
  | 'that replays do not track live runs'
  | 'that the judge is unstable';

interface History {
  readonly said: Said;
  readonly count: number;
  readonly of: number;
  readonly bar: number;
}

const sharesOf = (most: number): readonly { count: number; of: number }[] =>
  Array.from({ length: most }, (_, at) => at + 1).flatMap((of) =>
    Array.from({ length: of + 1 }, (_, count) => ({ count, of })),
  );

const HISTORIES: readonly History[] = sharesOf(60).flatMap((share) => [
  ...[0.125, 0.2].flatMap((bar): readonly History[] => [
    { said: 'how often two replays disagree', ...share, bar },
    // It is said only of a share over the bar.
    ...(share.count > bar * share.of
      ? [
          {
            said: 'that replays do not track live runs' as const,
            ...share,
            bar,
          },
        ]
      : []),
  ]),
  ...(share.count < JUDGE_BAR * share.of
    ? [
        {
          said: 'that the judge is unstable' as const,
          ...share,
          bar: JUDGE_BAR,
        },
      ]
    : []),
]);

const sideOf = (figure: number, bar: number): string =>
  figure === bar ? 'at the bar' : figure > bar ? 'over it' : 'under it';

const sentenceOf = ({ said, count, of, bar }: History): string => {
  switch (said) {
    case 'how often two replays disagree':
      return discordanceSaid(count, of, bar);
    case 'that replays do not track live runs':
      return notSearchableText({
        kind: 'replay-off-live',
        shortfalls: ['discordance'],
        success: 1,
        discordance: count / of,
        runs: 20,
        succeeded: 20,
        pairedTasks: of,
        sentBackRuns: 0,
        sentBackSucceeded: 0,
        sentBackMeasure: 'own-work',
        uncorrectedTasks: 10,
        sentBackTasks: 5,
        sidesRead: ['accepted', 'sent-back'],
        missedClaims: [],
        referenceMisses: 0,
        minSuccess: 0.7,
        maxSentBackSuccess: 0.3,
        maxDiscordance: bar,
        minSideTasks: 5,
      }).todo;
    case 'that the judge is unstable':
      return judgeUnstableFigures(
        { kind: 'judge-unstable', agreement: count / of, compared: of },
        [],
      );
  }
};

oracleProperty({
  id: 'replays-figures-said',
  law: {
    statement:
      'Where Spotlight tells a person how often two replays disagreed, or how often the judge agreed with itself, beside the most or the least it allows, the two percentages stand as the counts do: over the bar, under it or at it. Each is less than a point off.',
    authority:
      "The code's own: set-health.ts and replay-calibration.ts compare the counts, not the rounded percentages, and the sentence gives the reason for that.",
    limits:
      'Shares of up to 60 runs or tasks, with bars of 12.5% and 20% for replays and the 80% of the judge. The table of a judge proposal rounds to whole percentages and shows the counts beside them. The page of the web app is not read here.',
  },
  owns: [
    'src/contexts/replays/application/rendering/skip-advice.ts#againstBar',
    'src/contexts/replays/application/rendering/skip-advice.ts#discordanceSaid',
    'src/contexts/replays/application/rendering/skip-advice.ts#judgeUnstableFigures',
    'src/contexts/replays/application/rendering/not-searchable.text.ts#offLiveFigure',
  ],
  histories: HISTORIES,
  label: ({ said, count, of, bar }) => `${said}: ${count} of ${of}, bar ${bar}`,
  model: ({ count, of, bar }) => ({
    side: sideOf(count / of, bar),
  }),
  driver: noting((history: History, observe) => {
    const sentence = sentenceOf(history);
    const said = [...sentence.matchAll(/([\d.]+)%/g)].map((each) =>
      Number(each[1]),
    );
    const figure = itemAt(said, 0);
    const bar = itemAt(said, 1);

    observe('sentence', sentence);
    observe(
      'side',
      figure === undefined || bar === undefined
        ? 'no figures'
        : sideOf(figure, bar),
    );
    observe(
      'close',
      figure !== undefined &&
        bar !== undefined &&
        Math.abs(figure - (100 * history.count) / history.of) < 1 &&
        Math.abs(bar - 100 * history.bar) < 1,
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'side',
      'the figure stands where the counts do',
      seen(observations, 'side'),
      expected.side,
    ) ??
    differs(
      'close',
      'the figure is right',
      seen(observations, 'close'),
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
      name: 'no figures are said',
      law: 'the figure stands where the counts do',
      history: { enumerated: 0 },
      corrupt: saying('side', 'no figures'),
    },
  ],
});
