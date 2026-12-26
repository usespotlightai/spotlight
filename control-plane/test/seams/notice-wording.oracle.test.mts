// What a person reads of a notice, however long and however many its texts are.
//
//   a point of 2,500 characters    // → it is said in three points
//   a headline of 201 characters    // → it is cut, and said in full as the first point
//   40 points    // → the first 19, and how many are not shown in full
//   no point    // → the headline again: a notice is never lost over its words
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';

import { noting, saying, seen } from './histories';

const FAMILY = '👨‍👩‍👧‍👦';

const TEXTS = {
  words: (length: number, name: string) =>
    `${name} ${'some words '.repeat(length)}`.slice(0, length - 1).concat('.'),
  unbroken: (length: number, name: string) =>
    name.concat('x'.repeat(length)).slice(0, length),
  emoji: (length: number, name: string) =>
    name
      .concat('🙂'.repeat(length))
      .slice(0, name.length + 2 * Math.floor((length - name.length) / 2)),
  families: (length: number, name: string) =>
    `${name}${FAMILY.repeat(Math.max(0, Math.ceil((length - name.length) / FAMILY.length)))}`,
  accents: (length: number, name: string) =>
    `${name}${'e\u0301'.repeat(Math.max(0, Math.ceil((length - name.length) / 2)))}`,
} as const;

type Text = keyof typeof TEXTS;

const ALL_TEXTS = [
  'words',
  'unbroken',
  'emoji',
  'families',
  'accents',
] as const satisfies readonly Text[];

interface History {
  readonly text: Text;
  readonly headline: number;
  readonly short: number;
  // The length of the one long point; null without one.
  readonly long: number | null;
  readonly longFirst: boolean;
  readonly blanks: boolean;
}

const HISTORIES = ALL_TEXTS.flatMap((text) =>
  [20, 200, 201, 1_500].flatMap((headline) =>
    [0, 1, 17, 18, 19, 20, 21, 40].flatMap((short) =>
      [null, 1_000, 1_001, 2_500, 25_000].flatMap((long) =>
        (long === null ? [true] : [true, false]).flatMap((longFirst) =>
          [false, true].map((blanks): History => ({
            text,
            headline,
            short,
            long,
            longFirst,
            blanks,
          })),
        ),
      ),
    ),
  ),
);

const given = ({ text, headline, short, long, longFirst }: History) => {
  const shorts = Array.from({ length: short }, (_, at) => `Point ${at + 1}.`);
  // A name of an odd length, so that the border of a point falls within an emoji.
  const longs = long === null ? [] : [TEXTS[text](long, 'Longest')];

  return {
    headline: TEXTS[text](headline, 'Headline'),
    points: longFirst ? [...longs, ...shorts] : [...shorts, ...longs],
  };
};

// Whether a text has a part of what is read as one character: half an emoji, someone alone out of a family, or a letter apart from its accent.
const isBroken = (kind: Text, said: string): boolean =>
  /\p{Surrogate}/u.test(said) ||
  /[\u{1f466}-\u{1f469}\u200d]/u.test(said.replaceAll(FAMILY, '')) ||
  said.replaceAll('e\u0301', '').includes('\u0301') ||
  (kind === 'accents' && /e…?$/.test(said));

const LEFT_OUT = /^(\d+) more points? (?:is|are) not shown in full\.$/;

// Where a text is broken is not said, so spaces do not count.
const unspaced = (texts: readonly string[]): string =>
  texts.join('').replaceAll(/\s/g, '');

// How many of the texts what is shown does not say to their end.
const unsaid = (texts: readonly string[], shown: string): number =>
  texts.filter(
    (_, at) => unspaced(texts.slice(0, at + 1)).length > shown.length,
  ).length;

oracleProperty({
  id: 'notice-wording',
  law: {
    statement:
      'Every notice with a headline can be built, whatever its texts are: 1 to 20 points of 1 to 1,000 characters each under a headline of at most 200, with nothing broken that is read as one character, such as a family emoji or a letter with its accent. What it says is every text in full and in order, a headline that is too long among them as the first; or, when 20 points do not hold them, the first 19 points of them and then how many texts are not shown in full.',
    authority:
      'The limits are those of notice.aggregate.spec.ts. That no text is lost without the notice saying so is the rule that this oracle came with: a notice that could not be built was lost, with its reason only in the logs.',
    limits:
      'One long text beside the headline. Where a text is broken is not said, only that spaces alone go there. A blank headline is refused, which notice.aggregate.spec.ts says. The words of each notice are for the context that sends it.',
  },
  owns: [
    'src/contexts/work/domain/value-objects/notice-wording.vo.ts#NoticeWording.fitting',
  ],
  histories: HISTORIES,
  label: ({ text, headline, short, long, longFirst, blanks }) =>
    `headline of ${headline}, ${short} short points, ${long === null ? 'no long one' : `one of ${long} ${longFirst ? 'before' : 'after'} them`}, ${text}${blanks ? ', blank ones between' : ''}`,
  model: (history) => {
    const { headline, points } = given(history);
    const texts = [...(headline.length > 200 ? [headline] : []), ...points];

    return {
      texts: texts.length > 0 ? texts : [headline],
      headline: headline.length > 200 ? null : headline,
    };
  },
  driver: noting((history, observe) => {
    const { headline, points } = given(history);
    const wording = NoticeWording.fitting({
      headline,
      points: history.blanks
        ? ['', ...points.flatMap((each) => [each, ' \n '])]
        : points,
    });
    const said = [wording.headline, ...wording.points];

    observe('headline', wording.headline);
    observe('points', wording.points);
    observe(
      'fits',
      wording.headline.length <= 200 &&
        wording.points.length >= 1 &&
        wording.points.length <= 20 &&
        wording.points.every(
          (each) => each.trim().length >= 1 && each.length <= 1_000,
        ),
    );
    observe(
      'whole characters',
      said.every((each) => !isBroken(history.text, each)),
    );
  }),
  check: (_history, observations, expected): Verdict => {
    const read = seen(observations, 'points');
    const points: readonly string[] = Array.isArray(read)
      ? read.map(String)
      : [];
    const headline = String(seen(observations, 'headline'));
    const leftOut = LEFT_OUT.exec(points[points.length - 1] ?? '');
    const shown = unspaced(leftOut ? points.slice(0, -1) : points);
    const all = unspaced(expected.texts);

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'fits',
        'the words fit a notice',
        seen(observations, 'fits'),
        true,
      ) ??
      differs(
        'whole characters',
        'no character is broken',
        seen(observations, 'whole characters'),
        true,
      ) ??
      differs(
        'headline',
        'the headline, or its start',
        expected.headline === null
          ? headline.endsWith('…') &&
              expected.texts[0].startsWith(headline.slice(0, -1))
          : headline === expected.headline,
        true,
      ) ??
      differs(
        'points',
        'the texts, in order',
        shown,
        leftOut ? all.slice(0, shown.length) : all,
      ) ??
      differs(
        'points',
        'how many are not shown in full',
        leftOut
          ? { count: Number(leftOut[1]), points: points.length }
          : { count: 0 },
        leftOut
          ? { count: unsaid(expected.texts, shown), points: 20 }
          : { count: 0 },
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'the notice cannot be built',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'InvalidNoticeError'),
    },
    {
      name: 'a point is too long',
      law: 'the words fit a notice',
      history: { enumerated: 0 },
      corrupt: saying('fits', false),
    },
    {
      name: 'an emoji is broken',
      law: 'no character is broken',
      history: { enumerated: 0 },
      corrupt: saying('whole characters', false),
    },
    {
      name: 'the headline is another',
      law: 'the headline, or its start',
      history: { enumerated: 0 },
      corrupt: saying('headline', 'Another'),
    },
    {
      name: 'a text is lost without a word',
      law: 'the texts, in order',
      history: { enumerated: 0 },
      corrupt: saying('points', ['Another.']),
    },
    {
      name: 'it counts too many as not shown',
      law: 'how many are not shown in full',
      history: { enumerated: 0 },
      corrupt: saying('points', ['7 more points are not shown in full.']),
    },
  ],
});
