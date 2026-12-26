import { startOf } from '@shared-kernel/domain/cut';
import { InvalidNoticeError } from '@work/domain/exceptions/invalid-notice.error';

const MAX_HEADLINE = 200;

const MAX_POINTS = 20;

const MAX_POINT = 1_000;

// A text in pieces that each fit in a point, broken between words where one ends late enough.
const piecesOf = (text: string): readonly string[] => {
  const pieces: string[] = [];
  let rest = text;

  while (rest.length > MAX_POINT) {
    const start = startOf(rest, MAX_POINT);
    const space = start.search(/\s\S*$/);
    const piece = space > MAX_POINT / 2 ? start.slice(0, space) : start;

    pieces.push(piece.trimEnd());
    rest = rest.slice(piece.length).trimStart();
  }

  return [...pieces, rest];
};

const fittedPoints = (points: readonly string[]): readonly string[] => {
  const split = points.map(piecesOf);

  if (split.flat().length <= MAX_POINTS) {
    return split.flat();
  }

  const shown: string[] = [];
  let whole = 0;

  for (const pieces of split) {
    const room = MAX_POINTS - 1 - shown.length;

    shown.push(...pieces.slice(0, room));

    if (pieces.length > room) {
      break;
    }
    whole += 1;
  }

  const left = points.length - whole;

  return [
    ...shown,
    left === 1
      ? '1 more point is not shown in full.'
      : `${left} more points are not shown in full.`,
  ];
};

export class NoticeWording {
  private constructor(
    readonly headline: string,
    readonly points: readonly string[],
  ) {}

  /**
   * The wording made to fit, so a notice is never lost over how long its texts are: a headline that is too long is cut
   * and said in full as the first point, a point that is too long goes on in the next, and what is left out is counted.
   */
  static fitting(input: {
    headline: string;
    points: readonly string[];
  }): NoticeWording {
    const headline = input.headline.trim();
    const fits = headline.length <= MAX_HEADLINE;
    const points = [...(fits ? [] : [headline]), ...input.points]
      .map((each) => each.trim())
      .filter((each) => each !== '');

    return NoticeWording.of({
      headline: fits ? headline : `${startOf(headline, MAX_HEADLINE - 1)}…`,
      // One with nothing more to say says its headline.
      points: fittedPoints(points.length > 0 ? points : [headline]),
    });
  }

  static of(input: {
    headline: string;
    points: readonly string[];
  }): NoticeWording {
    const headline = input.headline.trim();
    const points = input.points.map((each) => each.trim());

    if (!headline || headline.length > MAX_HEADLINE) {
      throw new InvalidNoticeError(
        `headline must be 1 to ${MAX_HEADLINE} characters`,
      );
    }
    if (
      points.length === 0 ||
      points.length > MAX_POINTS ||
      points.some((each) => !each || each.length > MAX_POINT)
    ) {
      throw new InvalidNoticeError(
        `must make 1 to ${MAX_POINTS} points of 1 to ${MAX_POINT.toLocaleString('en-US')} characters each`,
      );
    }

    return new NoticeWording(headline, points);
  }
}
