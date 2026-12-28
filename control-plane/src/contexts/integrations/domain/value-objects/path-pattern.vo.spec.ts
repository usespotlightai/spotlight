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
