import { PathPattern } from '@integrations/domain/value-objects/path-pattern.vo';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

describe('PathPattern', () => {
  it.each([
    ['db/migrations/**', 'db/migrations/a/b.sql', true],
    ['db/migrations/*', 'db/migrations/a/b.sql', false],
    ['db/migrations/*', 'db/migrations/b.sql', true],
    ['db/migrations/', 'db/migrations/a.sql', true],
    ['**/*.sql', 'db/x.sql', true],
    ['**/*.sql', 'x.sql', true],
    ['**/x.sql', 'max.sql', false],
    ['db/', 'db', true],
    ['db/**', 'db', true],
    ['db/**/', 'db', true],
    ['db/', 'dbx', false],
    ['db/**', 'dbx/1', false],
    ['db/*', 'db', false],
    ['**/db/**', 'db/1', true],
    ['**/db/**', 'a/b/db', true],
    ['**/db/**', 'a/mydb/1', false],
    ['db/**/x', 'db/x', true],
    ['db/**/x', 'db/a/b/x', true],
    ['db/**/x', 'db/ax', false],
    ['db/**/x', 'dbx', false],
    ['**', 'a/b', true],
    ['**/**', 'a', true],
    ['src/?.ts', 'src/a.ts', true],
    ['src?a.ts', 'src/a.ts', false],
    ['a.b', 'axb', false],
    ['src/**/test/*.ts', 'src/a/test/b/test/c.ts', true],
    ['src/*-*.ts', 'src/a-b-c.ts', true],
    ['src/*-*.ts', 'src/a/b-c.ts', false],
    ['***', 'a/b', true],
    ['src', 'src/a.ts', false],
    ['/db/', 'db/1', true],
    ['/db/**', 'db', true],
    ['/db/', 'a/db/1', false],
    ['/*.sql', 'x.sql', true],
    ['/**/x.sql', 'a/x.sql', true],
    ['/', 'a/b', true],
  ])('%s against %s is %s', (glob, path, matched) => {
    expect(PathPattern.of(glob).matches(path)).toBe(matched);
  });

  it.each([
    ['./db/', /folder named \. or \.\./],
    ['db/../docs/', /folder named \. or \.\./],
    ['//db/', /two \/ in a row/],
    ['db//', /two \/ in a row/],
    ['**//x', /two \/ in a row/],
    ['{db,docs}/**', /one pattern for each, as in db\/\*\* and docs/],
    ['!db/', /does not leave files out/],
    [String.raw`db\1.sql`, /has a \\ in it/],
    [' db/', /space, a tab or a line break at its start or end/],
    ['db/ ', /space, a tab or a line break at its start or end/],
    ['db/\t', /space, a tab or a line break at its start or end/],
    ['db/\n', /space, a tab or a line break at its start or end/],
    ['\u00a0db/', /space, a tab or a line break at its start or end/],
  ])('refuses %s, and says what to write', (glob, reason) => {
    expect(PathPattern.refusalOf(glob)).toMatch(reason);
  });

  it.each([
    ['db/', 'db/1'],
    ['/', 'a'],
    ['/db/', 'db/1'],
    ['**/.github/**', '.github/ci.yml'],
    ['..a/*', '..a/b'],
    ['src/[id]/*', 'src/[id]/page.tsx'],
    ['{{name}}/*', '{{name}}/a'],
    ['a b/c', 'a b/c'],
    ['/!db/', '!db/1'],
    ['?db,docs}/**', '{db,docs}/1'],
    ['db?1.sql', String.raw`db\1.sql`],
    ['db/?a', 'db/ a'],
  ])('takes %s, which can match', (glob, path) => {
    expect(PathPattern.refusalOf(glob)).toBeNull();
    expect(PathPattern.of(glob).matches(path)).toBe(true);
  });

  it('refuses for its folders only what matches no file', () => {
    const parts = ['a', '.', '..', '/', '//', '*', '**', '?'];
    const names = ['a', '.a', 'a.', '...', 'aa'];
    const paths = [
      ...names,
      ...names.flatMap((one) => names.map((two) => `${one}/${two}`)),
      'a/a/a',
      'a/.a/a',
    ];
    let globs = [''];

    for (let length = 0; length < 4; length += 1) {
      globs = [
        ...new Set(globs.flatMap((glob) => parts.map((part) => glob + part))),
      ];

      const matching = globs.filter(
        (glob) =>
          PathPattern.refusalOf(glob) !== null &&
          paths.some((path) => PathPattern.of(glob).matches(path)),
      );

      expect(matching).toEqual([]);
    }
  });

  it.each([
    ['folders', '**/a'],
    ['words', '**a'],
    ['words within a folder', '*a'],
  ])('reads a pattern with many wildcards between %s quickly', (_, each) => {
    const pattern = PathPattern.of(`${each.repeat(30)}!`);

    expect(
      cpuMsOf(() => {
        expect(pattern.matches('a/a'.repeat(1_300))).toBe(false);
        expect(pattern.matches('a'.repeat(4_000))).toBe(false);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
