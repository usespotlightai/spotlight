// Whether a sentence that sets a share against its bar shows the share on the side of the bar where it is.
//
//   the judge agreed with itself on 35 of 44 runs, 80% needed  // → 79.5% against 80%, not 80% against 80%
import { calibrationLackText } from '@replays/application/rendering/calibration-lack.text';
import { JudgeProposalBody } from '@replays/application/rendering/judge-proposal-body';
import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import {
  calibrationCaveatText,
  discordanceSaid,
  judgeLooserThanTeam,
  judgeStricterThanTeam,
  judgeUnstableFigures,
} from '@replays/application/rendering/skip-advice';
import { stationChangeRefusalReason } from '@replays/application/rendering/station-change-refusals';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import type { SearchWarning } from '@replays/domain/services/search-warnings';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

interface Share {
  readonly count: number;
  readonly of: number;
}

type OffLive = Extract<SearchWarning, { readonly kind: 'replay-off-live' }>;

// A reading with one share on every side, and every bar at the same height.
const readingOf = (
  { count, of }: Share,
  bar: number,
  shortfalls: OffLive['shortfalls'],
): OffLive => ({
  kind: 'replay-off-live',
  shortfalls,
  success: count / of,
  discordance: count / of,
  runs: of,
  succeeded: count,
  pairedTasks: of,
  sentBackRuns: of,
  sentBackSucceeded: count,
  sentBackMeasure: 'own-work',
  uncorrectedTasks: 10,
  sentBackTasks: 5,
  sidesRead: ['accepted', 'sent-back'],
  missedClaims: [],
  referenceMisses: 0,
  minSuccess: bar,
  maxSentBackSuccess: bar,
  maxDiscordance: bar,
  minSideTasks: 5,
});

const caveatOf = (
  figure: 'success' | 'sent-back' | 'discordance',
  share: Share,
  bar: number,
): string =>
  calibrationCaveatText({
    kind: 'replay-borderline',
    borderlines: [{ figure, ...share }],
    minSuccess: bar,
    maxSentBackSuccess: bar,
    maxDiscordance: bar,
  });

const missOf = (
  figure: 'success' | 'sent-back' | 'discordance',
  share: Share,
  bar: number,
): string =>
  calibrationLackText({
    kind: 'off-live',
    misses: [{ figure, ...share, bar }],
  });

const proposalOf = (before: Share, after: Share, bar: number): string => {
  const read = ({ count, of }: Share) =>
    figuresOf({
      runs: of,
      succeeded: count,
      uncorrectedTasks: 10,
      sentBackRuns: of,
      sentBackSucceeded: count,
      sentBackTasks: 10,
      pairedTasks: of,
      discordantTasks: count,
    });

  return JudgeProposalBody.of({
    stationKey: 'implementation',
    lineKey: 'line',
    added: [],
    removed: [],
    kept: [],
    hardened: [],
    tightened: [],
    effects: [],
    before: read(before),
    after: read(after),
    agreement: {
      before: { agreed: before.count, compared: before.of },
      after: { agreed: after.count, compared: after.of },
      flips: { before: 0, after: 0 },
    },
    standard: CalibrationStandard.of({
      minSuccess: bar,
      maxSentBackSuccess: bar,
      maxDiscordance: bar,
    }),
    marked: 0,
    spent: null,
  });
};

// The line or sentence of a text that holds these words.
const partWith = (text: string, words: string): string =>
  text.split(/\n|(?<=\.) (?=[A-Z])/).find((each) => each.includes(words)) ??
  'not said';

type Side = 'under it' | 'at the bar' | 'over it';

const EVERY: readonly Side[] = ['under it', 'at the bar', 'over it'];

const AT_MOST = [12.5, 20];

const AT_LEAST = [62.5, 80];

const JUDGE_BAR = [80];

interface Sentence {
  // How many shares it sets against the bar: none where it says the counts.
  readonly shares: 0 | 1 | 2;
  readonly bars: readonly number[];
  // Where the share stands when Spotlight says it.
  readonly when: readonly Side[];
  readonly text: (first: Share, second: Share, bar: number) => string;
}

const SENTENCES: Readonly<Partial<Record<string, Sentence>>> = {
  'how often two replays disagree': {
    shares: 1,
    bars: AT_MOST,
    when: EVERY,
    text: ({ count, of }, _other, bar) => discordanceSaid(count, of, bar),
  },
  'that replays do not track live runs': {
    shares: 1,
    bars: AT_MOST,
    when: ['over it'],
    text: (share, _other, bar) =>
      notSearchableText(readingOf(share, bar, ['discordance'])).todo,
  },
  'that accepted work succeeds often enough': {
    shares: 1,
    bars: AT_LEAST,
    when: ['at the bar', 'over it'],
    text: (share, _other, bar) =>
      partWith(
        stationChangeRefusalReason('replay-off-live', new Date(0), {
          warning: readingOf(share, bar, ['discordance']),
        }),
        'enough against',
      ),
  },
  'that sent-back work passes seldom enough': {
    shares: 1,
    bars: AT_MOST,
    when: ['under it', 'at the bar'],
    text: (share, _other, bar) =>
      partWith(
        stationChangeRefusalReason('replay-off-live', new Date(0), {
          warning: readingOf(share, bar, ['success']),
        }),
        'The judge passed',
      ),
  },
  'that the judge is unstable': {
    shares: 1,
    bars: JUDGE_BAR,
    when: ['under it'],
    text: ({ count, of }) =>
      judgeUnstableFigures(
        { kind: 'judge-unstable', agreement: count / of, compared: of },
        [],
      ),
  },
  'that the noise sits on the pattern': {
    shares: 2,
    bars: AT_MOST,
    when: EVERY,
    text: (inside, outside, bar) =>
      calibrationCaveatText({
        kind: 'replay-noise-on-pattern',
        inside,
        outside,
        maxDiscordance: bar,
      }),
  },
  'how steady the judge is in a proposal': {
    shares: 2,
    bars: JUDGE_BAR,
    when: EVERY,
    text: (before, after) =>
      partWith(proposalOf(before, after, 0.2), 'the same verdict twice for'),
  },
  'the accepted row of a proposal': {
    shares: 2,
    bars: AT_LEAST,
    when: EVERY,
    text: (before, after, bar) =>
      partWith(proposalOf(before, after, bar), '| Replays of first runs'),
  },
  'the sent-back row of a proposal': {
    shares: 2,
    bars: AT_MOST,
    when: EVERY,
    text: (before, after, bar) =>
      partWith(proposalOf(before, after, bar), 'sent back that'),
  },
  'the A/A row of a proposal': {
    shares: 2,
    bars: AT_MOST,
    when: EVERY,
    text: (before, after, bar) =>
      partWith(proposalOf(before, after, bar), '| A/A discordance'),
  },
  'that the judge is stricter than the team': {
    shares: 0,
    bars: AT_LEAST,
    when: ['under it'],
    text: (share, _other, bar) =>
      judgeStricterThanTeam(readingOf(share, bar, ['success'])),
  },
  'that the judge is looser than the team': {
    shares: 0,
    bars: AT_MOST,
    when: ['over it'],
    text: (share, _other, bar) =>
      judgeLooserThanTeam(readingOf(share, bar, ['sent-back'])),
  },
  ...Object.fromEntries(
    (['success', 'sent-back', 'discordance'] as const).flatMap(
      (figure): readonly (readonly [string, Sentence])[] => {
        const bars = figure === 'success' ? AT_LEAST : AT_MOST;

        return [
          [
            `that a calibration missed on ${figure}`,
            {
              shares: 0,
              bars,
              when: [figure === 'success' ? 'under it' : 'over it'],
              text: (share, _other, bar) => missOf(figure, share, bar),
            },
          ],
          [
            `that ${figure} is near its bar`,
            {
              shares: 0,
              bars,
              when: EVERY,
              text: (share, _other, bar) => caveatOf(figure, share, bar),
            },
          ],
        ];
      },
    ),
  ),
};

interface History extends Share {
  readonly said: string;
  // In percent, as a person sets it.
  readonly bar: number;
}

const sideOf = (figure: number, bar: number): Side =>
  figure === bar ? 'at the bar' : figure > bar ? 'over it' : 'under it';

const SHARES: readonly Share[] = Array.from(
  { length: 60 },
  (_, at) => at + 1,
).flatMap((of) =>
  Array.from({ length: of + 1 }, (_, count) => ({ count, of })),
);

const HISTORIES: readonly History[] = Object.entries(SENTENCES).flatMap(
  ([said, sentence]) =>
    (sentence?.bars ?? []).flatMap((bar) =>
      SHARES.filter(({ count, of }) =>
        sentence?.when.includes(sideOf(100 * count, bar * of)),
      ).map((share) => ({ said, ...share, bar })),
    ),
);

// A sentence of two shares sets this one first and the rest of its runs second.
const sharesSaid = ({ said, count, of }: History): readonly Share[] =>
  [
    { count, of },
    { count: of - count, of },
  ].slice(0, SENTENCES[said]?.shares ?? 0);

oracleProperty({
  id: 'replays-figures-said',
  law: {
    statement:
      'Where Spotlight tells a person how often replays succeeded, how often two of them disagreed or how often the judge agreed with itself, beside the most or the least it allows, each percentage stands to the bar as its counts do: over it, under it or at it. Each is less than a point off, and the bar is said as it is set: 12.5%, not 13%.',
    authority:
      "The code's own: set-health.ts and replay-calibration.ts compare the counts, not the rounded percentages, and the sentence gives the reason for that.",
    limits:
      'Shares of up to 60 runs or tasks, bars of 12.5%, 20%, 62.5% and 80%, and only the 80% for how steady the judge is. A bar is said to three decimals, and a share closer to its bar than that can still look equal to it. The table of the reworded claims in a judge proposal has no bar and rounds to whole percentages. The page of the web app is not read here.',
  },
  owns: [
    'src/contexts/replays/application/rendering/skip-advice.ts#againstBar',
    'src/contexts/replays/application/rendering/skip-advice.ts#barSaid',
    'src/contexts/replays/application/rendering/skip-advice.ts#discordanceSaid',
    'src/contexts/replays/application/rendering/skip-advice.ts#judgeUnstableFigures',
    'src/contexts/replays/application/rendering/skip-advice.ts#nearBar',
    'src/contexts/replays/application/rendering/calibration-lack.text.ts#missSaid',
    'src/contexts/replays/application/rendering/judge-proposal-body.ts#agreementLine',
    'src/contexts/replays/application/rendering/judge-proposal-body.ts#readingRows',
    'src/contexts/replays/application/rendering/not-searchable.text.ts#offLiveFigure',
    'src/contexts/replays/application/rendering/station-change-refusals.ts#offLiveFigures',
  ],
  histories: HISTORIES,
  label: ({ said, count, of, bar }) => `${said}: ${count} of ${of}, bar ${bar}`,
  model: (history) => ({
    bar: history.bar,
    sides: sharesSaid(history).map(({ count, of }) =>
      sideOf(100 * count, history.bar * of),
    ),
  }),
  driver: noting((history: History, observe) => {
    const { said, count, of, bar } = history;
    const shares = sharesSaid(history);
    const sentence =
      SENTENCES[said]?.text(
        { count, of },
        { count: of - count, of },
        bar / 100,
      ) ?? 'not said';
    const figures = [...sentence.matchAll(/([\d.]+)%/g)].map((each) =>
      Number(each[1]),
    );
    const barSaid = itemAt(figures, shares.length);

    observe('sentence', sentence);
    observe('bar', barSaid ?? 'no bar');
    observe(
      'sides',
      figures
        .slice(0, shares.length)
        .map((figure) => sideOf(figure, barSaid ?? Number.NaN)),
    );
    observe(
      'close',
      shares.every((share, at) => {
        const figure = itemAt(figures, at);

        return (
          figure !== undefined &&
          Math.abs(figure - (100 * share.count) / share.of) < 1
        );
      }),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'bar',
      'the bar is said as it is set',
      seen(observations, 'bar'),
      expected.bar,
    ) ??
    differs(
      'sides',
      'each figure stands where the counts do',
      seen(observations, 'sides'),
      expected.sides,
    ) ??
    differs(
      'close',
      'the figures are right',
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
      name: 'the bar is rounded',
      law: 'the bar is said as it is set',
      history: { enumerated: 0 },
      corrupt: saying('bar', 13),
    },
    {
      name: 'no figures are said',
      law: 'each figure stands where the counts do',
      history: { enumerated: 0 },
      corrupt: saying('sides', []),
    },
  ],
});
