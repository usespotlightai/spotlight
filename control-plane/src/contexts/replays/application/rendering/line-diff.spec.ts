import {
  cutHunk,
  diffHunks,
  lineDiff,
} from '@replays/application/rendering/line-diff';
import { describe, expect, it } from 'vitest';

const marked = (was: string, now: string): string[] =>
  lineDiff(was, now).map(
    (each) =>
      `${{ same: ' ', removed: '-', added: '+' }[each.kind]}${each.text}`,
  );

describe('lineDiff', () => {
  it('marks every line the same when nothing changed', () => {
    expect(marked('a\nb', 'a\nb')).toEqual([' a', ' b']);
  });

  it('finds a replaced line between kept ones', () => {
    expect(marked('a\nb\nc', 'a\nB\nc')).toEqual([' a', '-b', '+B', ' c']);
  });

  it('finds added and removed lines with the longest common run kept', () => {
    expect(marked('a\nb\nc\nd', 'a\nc\nd\ne')).toEqual([
      ' a',
      '-b',
      ' c',
      ' d',
      '+e',
    ]);
    expect(marked('x\na\ny\nb', 'a\nb')).toEqual(['-x', ' a', '-y', ' b']);
  });

  it('reads Windows line ends as line ends', () => {
    expect(marked('a\r\nb', 'a\nb')).toEqual([' a', ' b']);
  });

  it('falls back to removed then added when the middle is too large to compare', () => {
    const was = Array.from({ length: 2_500 }, (_, at) => `w${at}`).join('\n');
    const now = Array.from({ length: 2_500 }, (_, at) => `n${at}`).join('\n');
    const lines = lineDiff(`top\n${was}\nend`, `top\n${now}\nend`);

    expect(lines).toHaveLength(5_002);
    expect(lines[0]).toEqual({ kind: 'same', text: 'top' });
    expect(lines[1]).toEqual({ kind: 'removed', text: 'w0' });
    expect(lines[2_501]).toEqual({ kind: 'added', text: 'n0' });
    expect(lines[lines.length - 1]).toEqual({ kind: 'same', text: 'end' });
  });
});

describe('diffHunks', () => {
  const numbered = (count: number): string =>
    Array.from({ length: count }, (_, at) => `line ${at + 1}`).join('\n');

  it('has no hunk when nothing changed', () => {
    expect(diffHunks(lineDiff('a', 'a'))).toEqual([]);
  });

  it('keeps three lines of context around a change, numbered from one', () => {
    const [hunk, ...rest] = diffHunks(
      lineDiff(numbered(100), numbered(100).replace('line 49', 'line 49!')),
    );

    expect(rest).toEqual([]);
    expect(hunk).toMatchObject({
      wasStart: 46,
      wasCount: 7,
      nowStart: 46,
      nowCount: 7,
    });
    expect(hunk.lines.map((each) => each.text)).toEqual([
      'line 46',
      'line 47',
      'line 48',
      'line 49',
      'line 49!',
      'line 50',
      'line 51',
      'line 52',
    ]);
  });

  it('joins changes whose context touches and splits those far apart', () => {
    const was = numbered(40);
    const near = was
      .replace('line 10\n', 'line 10!\n')
      .replace('line 15\n', 'line 15!\n');
    const far = was
      .replace('line 10\n', 'line 10!\n')
      .replace('line 30\n', 'line 30!\n');

    expect(diffHunks(lineDiff(was, near))).toHaveLength(1);
    expect(
      diffHunks(lineDiff(was, far)).map((each) => [
        each.wasStart,
        each.nowStart,
      ]),
    ).toEqual([
      [7, 7],
      [27, 27],
    ]);
  });

  it('counts a pure insertion from the line before it', () => {
    const [hunk] = diffHunks(lineDiff('a\nb', 'a\nnew\nb'), 0);

    expect(hunk).toMatchObject({
      wasStart: 1,
      wasCount: 0,
      nowStart: 2,
      nowCount: 1,
    });
  });

  it('recounts a cut hunk from its first lines', () => {
    const [hunk] = diffHunks(lineDiff('a\nb\nc\nd', 'a\nB\nC\nd'));

    expect(cutHunk(hunk, 3)).toMatchObject({
      wasStart: 1,
      wasCount: 3,
      nowStart: 1,
      nowCount: 1,
    });
    expect(cutHunk(diffHunks(lineDiff('a\nb', 'x\ny'), 0)[0], 2)).toMatchObject(
      {
        wasStart: 1,
        wasCount: 2,
        nowStart: 0,
        nowCount: 0,
      },
    );
  });
});
