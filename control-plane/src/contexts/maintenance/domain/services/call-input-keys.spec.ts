import { DIGEST_LIMITS } from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  inputKeyOf,
  shownInputOf,
} from '@maintenance/domain/services/call-input-keys';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const bash = (command: string, more: Record<string, unknown> = {}): string =>
  JSON.stringify({ command, ...more });

const keyOf = (input: string | null, shell = true): string | null =>
  inputKeyOf({ input, inputCut: false, shell });

const sameKey = (a: string | null, b: string | null, shell = true): boolean =>
  keyOf(a, shell) === keyOf(b, shell);

describe('the key of a call input', () => {
  it('joins inputs that differ only in spaces around and between words', () => {
    expect(sameKey('  npm   test\n', 'npm test')).toBe(true);
    expect(sameKey(bash('npm  test --  sum'), bash(' npm test -- sum '))).toBe(
      true,
    );
  });

  it('joins JSON inputs that differ only in key order', () => {
    expect(
      sameKey(
        JSON.stringify({ command: 'npm test', timeout: 60 }),
        JSON.stringify({ timeout: 60, command: 'npm test' }),
      ),
    ).toBe(true);
  });

  it('leaves out the description of a shell call only', () => {
    const described = (description: string) =>
      bash('npm test', { description });

    expect(
      sameKey(described('Run the tests'), described('Run them again')),
    ).toBe(true);
    expect(
      sameKey(described('Run the tests'), described('Run them again'), false),
    ).toBe(false);
  });

  it('joins inputs that differ only in timestamps, times of day or numbered temp paths', () => {
    const variants: readonly (readonly [string, string])[] = [
      [
        'gh run list --created 2026-11-29T10:00:00Z',
        'gh run list --created 2026-11-29T10:04:31.120Z',
      ],
      ['tail -n 5 log # at 10:01:02', 'tail -n 5 log # at 10:01:44'],
      ['cat /tmp/tmp.XyZ123/out.log', 'cat /tmp/tmp.AbC987/out.log'],
      [
        'cat /var/folders/x1/abc_9/T/vitest-91/out.log',
        'cat /var/folders/x1/abc_9/T/vitest-17/out.log',
      ],
    ];

    for (const [a, b] of variants) {
      expect(sameKey(bash(a), bash(b))).toBe(true);
      expect(sameKey(a, b)).toBe(true);
    }
  });

  it('keeps different reads apart: other files, offsets, commits, run ids, uuids and numbers', () => {
    const different: readonly (readonly [string, string])[] = [
      ['cat src/a.ts', 'cat src/b.ts'],
      ['sed -n 1,40p src/a.ts', 'sed -n 41,80p src/a.ts'],
      ['npm test -- sum', 'npm test -- product'],
      ['psql -p 5432', 'psql -p 5433'],
      ['git show 3f2a9c1e', 'git show a79555f28'],
      ['gh run view 19283746501 --log', 'gh run view 19283746502 --log'],
      [
        'curl /api/runs/0d6e4079-2a3f-4c1e-9a5b-8f0e2c7d1b3a',
        'curl /api/runs/5b1f9e2a-7c3d-4e8f-a1b2-c3d4e5f6a7b8',
      ],
      ['kill 48211', 'kill 50377'],
      ['cat /tmp/out.log', 'cat /tmp/err.log'],
    ];

    for (const [a, b] of different) {
      expect(sameKey(bash(a), bash(b))).toBe(false);
    }

    const read = (offset: number) =>
      JSON.stringify({
        file_path: '/workspace/api/big.ts',
        offset,
        limit: 2000,
      });

    expect(sameKey(read(10_000), read(12_000), false)).toBe(false);
    expect(sameKey(read(12_000), read(14_000), false)).toBe(false);
    expect(sameKey(read(10_000), read(10_000), false)).toBe(true);
    expect(
      sameKey(
        bash('npm test', { cwd: 'api' }),
        bash('npm test', { cwd: 'web' }),
      ),
    ).toBe(false);
    expect(sameKey(null, bash(''))).toBe(false);
  });

  it('gives an input cut at the trail limit no key, so it joins no other call', () => {
    const input = bash('x'.repeat(3_000));

    expect(inputKeyOf({ input, inputCut: true, shell: true })).toBeNull();
    expect(inputKeyOf({ input: null, inputCut: false, shell: true })).toBe('');
  });

  it('keys any input within its limit, and keeps long inputs apart when they differ after the cut', () => {
    const head = 'x'.repeat(DIGEST_LIMITS.inputKey);

    expect(sameKey(`${head} a`, `${head} b`)).toBe(false);
    fc.assert(
      fc.property(
        fc.option(fc.string({ unit: 'binary' })),
        fc.boolean(),
        (input, shell) => {
          const key = keyOf(input, shell);

          expect(key?.length).toBeLessThanOrEqual(DIGEST_LIMITS.inputKey);
          expect(keyOf(input, shell)).toBe(key);
        },
      ),
    );
  });

  it('joins any two inputs that differ only in a drawn volatile token of one kind, and keeps drawn numbers apart', () => {
    const kinds = [
      fc
        .date({
          min: new Date('2000-01-01T00:00:00Z'),
          max: new Date('2099-12-31T23:59:59Z'),
          noInvalidDate: true,
        })
        .map((each) => each.toISOString()),
      fc
        .tuple(
          fc.stringMatching(/^[A-Za-z_.]{0,8}$/),
          fc.integer({ min: 0, max: 999 }),
        )
        .map(([name, number]) => `/tmp/${name}${number}`),
    ];
    const pair = fc.oneof(...kinds.map((kind) => fc.tuple(kind, kind)));
    const command = fc.constantFrom('cat', 'curl', 'gh run view', 'kill');

    fc.assert(
      fc.property(command, pair, (program, [a, b]) => {
        expect(sameKey(bash(`${program} ${a}`), bash(`${program} ${b}`))).toBe(
          true,
        );
      }),
    );
    fc.assert(
      fc.property(
        command,
        fc.integer({ min: 0 }),
        fc.integer({ min: 0 }),
        (program, a, b) => {
          expect(
            sameKey(bash(`${program} ${a}`), bash(`${program} ${b}`)),
          ).toBe(a === b);
        },
      ),
    );
  });
});

describe('the shown input of a call', () => {
  it('shows a JSON input on one line', () => {
    expect(
      shownInputOf(
        JSON.stringify({ command: 'npm test', timeout: 60 }, null, 2),
      ),
    ).toBe('{"command":"npm test","timeout":60}');
  });

  it('trims the input, cuts it to its limit and shows no empty input', () => {
    expect(shownInputOf('  npm test \n')).toBe('npm test');
    expect(shownInputOf('   ')).toBeNull();
    expect(shownInputOf(null)).toBeNull();
    expect(shownInputOf('y'.repeat(1_000))).toHaveLength(DIGEST_LIMITS.input);
  });
});
