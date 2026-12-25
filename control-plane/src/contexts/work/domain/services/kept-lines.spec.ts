import { keptBy } from '@work/domain/services/kept-lines';
import { describe, expect, it } from 'vitest';

const EXTENDED = { extended: true, ignoringCase: false };

const LINES = [
  'FAIL  test/a.test.ts',
  ' Tests  1 failed | 2 passed (3)',
  ' Test Files  1 passed (1)',
  'Error: no such file',
  '✗ sorts',
  'done',
];

const kept = (pattern: string, options = EXTENDED) => {
  const keeps = keptBy(pattern, options);

  return (
    keeps &&
    LINES.map((each, at) => (keeps(each) ? at : -1)).filter((at) => at >= 0)
  );
};

describe('the lines a grep keeps', () => {
  it.each([
    ['FAIL|Error|✗', [0, 3, 4]],
    ['^ *(Tests|Test Files)', [1, 2]],
    ['^\\s*Tests', [1]],
    ['[0-9]+ failed', [1]],
    ['\\d+ (failed|passed)', [1, 2]],
    ['Tests.*failed', [1]],
    ['^(FAIL|done)$', [5]],
    ['\\(3\\)$', [1]],
    ['a\\.test', [0]],
    ['fail', [1]],
  ])('are known for %s', (pattern, lines) => {
    expect(kept(pattern)).toEqual(lines);
  });

  it('are found in either case, and by the signs of a basic pattern', () => {
    expect(kept('fail', { extended: true, ignoringCase: true })).toEqual([
      0, 1,
    ]);
    expect(
      kept('FAIL\\|Error', { extended: false, ignoringCase: false }),
    ).toEqual([0, 3]);
    expect(
      kept('FAIL|Error', { extended: false, ignoringCase: false }),
    ).toEqual([]);
  });

  it.each([
    '(a|b)*',
    '(FAIL',
    'FAIL)',
    '[Tt]ests',
    'a.b',
    'x{2}',
    '\\bFAIL',
    'a'.repeat(301),
  ])('are not known for %s', (pattern) => {
    expect(keptBy(pattern, EXTENDED)).toBeNull();
  });
});
