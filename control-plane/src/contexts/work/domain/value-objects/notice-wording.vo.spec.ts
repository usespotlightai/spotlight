import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { describe, expect, it } from 'vitest';

const fitting = (points: readonly string[], headline = 'The search stalled') =>
  NoticeWording.fitting({ headline, points });

describe('NoticeWording made to fit', () => {
  it('keeps words that fit as they are', () => {
    const points = ['First.', 'x'.repeat(1_000)];

    expect(fitting(points)).toMatchObject({
      headline: 'The search stalled',
      points,
    });
  });

  it('goes on in the next point where one is too long, between two words', () => {
    const { points } = fitting([`${'word '.repeat(250)}end`, 'Last.']);

    expect(points).toEqual([
      'word '.repeat(200).trim(),
      `${'word '.repeat(50)}end`,
      'Last.',
    ]);
  });

  it('breaks a text without words where it must, never within an emoji', () => {
    const text = `x${'🙂'.repeat(600)}`;
    const { points } = fitting([text]);

    expect(points.map((each) => each.length)).toEqual([999, 202]);
    expect(points.join('')).toBe(text);
  });

  it('goes on in the next point where one character alone is longer than a point', () => {
    const text = `e${'\u0301'.repeat(2_500)}`;

    expect(fitting([text]).points.join('')).toBe(text);
  });

  it('says how many points are not shown in full', () => {
    const many = Array.from({ length: 23 }, (_, at) => `Point ${at + 1}.`);

    expect(fitting(many).points).toEqual([
      ...many.slice(0, 19),
      '4 more points are not shown in full.',
    ]);
    expect(fitting(['x'.repeat(20_001)]).points).toEqual([
      ...Array.from({ length: 19 }, () => 'x'.repeat(1_000)),
      '1 more point is not shown in full.',
    ]);
  });

  it('says a headline that is too long in full as its first point', () => {
    const headline = 'h'.repeat(201);
    const wording = fitting(['Why.'], headline);

    expect(wording.headline).toBe(`${'h'.repeat(199)}…`);
    expect(wording.points).toEqual([headline, 'Why.']);
  });

  it('leaves out a blank point, and says its headline when nothing is left', () => {
    expect(fitting([' ', 'Why.']).points).toEqual(['Why.']);
    expect(fitting([' ']).points).toEqual(['The search stalled']);
    expect(fitting([]).points).toEqual(['The search stalled']);
  });
});
