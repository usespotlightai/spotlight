import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { checkFailureOf } from '@shared-kernel/domain/services/check-failure';
import { describe, expect, it } from 'vitest';

const ESC = String.fromCharCode(27);

const VITEST = [
  ` ${ESC}[31m❯${ESC}[39m test/db-owner.test.ts (5 tests | 1 failed) 7036ms`,
  `     ${ESC}[32m✓${ESC}[39m new incidents have null owners 160ms`,
  `     ${ESC}[31m×${ESC}[39m migrates an old-schema db, and is idempotent${ESC}[33m 5087${ESC}[2mms${ESC}[22m${ESC}[39m`,
  `${ESC}[31m⎯⎯⎯⎯⎯⎯⎯${ESC}[39m${ESC}[1m${ESC}[41m Failed Tests 2 ${ESC}[49m${ESC}[22m${ESC}[31m⎯⎯⎯⎯⎯⎯⎯${ESC}[39m`,
  '',
  `${ESC}[41m${ESC}[1m FAIL ${ESC}[22m${ESC}[49m test/db-owner.test.ts${ESC}[2m > ${ESC}[22mincident owner columns${ESC}[2m > ${ESC}[22mmigrates an old-schema db, and is idempotent`,
  `${ESC}[31m${ESC}[1mTestTimeoutError${ESC}[22m: Test timed out in 5000ms.${ESC}[39m`,
  `${ESC}[31mIf this is a long-running test, pass a timeout value as the last argument.${ESC}[39m`,
  `${ESC}[36m ${ESC}[2m❯${ESC}[22m test/db-owner.test.ts:${ESC}[2m92:3${ESC}[22m${ESC}[39m`,
  '     90|   });',
  '     91|',
  `${ESC}[31m     92|${ESC}[39m   it('migrates an old-schema db', () => {`,
  '       |   ^',
  `${ESC}[31m${ESC}[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯${ESC}[22m${ESC}[39m`,
  '',
  `${ESC}[41m${ESC}[1m FAIL ${ESC}[22m${ESC}[49m test/maintenance-events.test.ts${ESC}[2m > ${ESC}[22mstarted_event_at migration${ESC}[2m > ${ESC}[22mdoes not fire retroactively`,
  `${ESC}[31m${ESC}[1mTestTimeoutError${ESC}[22m: Test timed out in 5000ms.${ESC}[39m`,
  `${ESC}[31m${ESC}[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯${ESC}[22m${ESC}[39m`,
  '',
  ` ${ESC}[2mTest Files ${ESC}[22m ${ESC}[1m${ESC}[31m2 failed${ESC}[39m${ESC}[22m${ESC}[2m | ${ESC}[22m${ESC}[1m${ESC}[32m61 passed${ESC}[39m${ESC}[22m${ESC}[90m (63)${ESC}[39m`,
  `${ESC}[2m      Tests ${ESC}[22m ${ESC}[1m${ESC}[31m2 failed${ESC}[39m${ESC}[22m${ESC}[2m | ${ESC}[22m${ESC}[1m${ESC}[32m763 passed${ESC}[39m${ESC}[22m${ESC}[90m (765)${ESC}[39m`,
  'npm error Lifecycle script `test` failed with error:',
  '> web@0.0.0 test',
  ' ✓ src/contrast.test.ts (3 tests) 81ms',
].join('\r\n');

describe('the failure a check output shows', () => {
  it('names the failed tests of vitest and keeps why they failed, without colours or code frames', () => {
    expect(checkFailureOf(VITEST)).toEqual({
      kind: 'shown',
      tests: [
        'test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent',
        'test/maintenance-events.test.ts > started_event_at migration > does not fire retroactively',
      ],
      lines: [
        'FAIL test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent',
        'TestTimeoutError: Test timed out in 5000ms.',
        'If this is a long-running test, pass a timeout value as the last argument.',
        '❯ test/db-owner.test.ts:92:3',
        'FAIL test/maintenance-events.test.ts > started_event_at migration > does not fire retroactively',
        'Test Files 2 failed | 61 passed (63)',
        'Tests 2 failed | 763 passed (765)',
      ],
    });
  });

  it('names the failed tests of jest', () => {
    const failure = checkFailureOf(
      [
        'FAIL src/settings.test.ts',
        '  ● settings › reads the default',
        '',
        '    expect(received).toBe(expected) // Object.is equality',
        '    Expected: 2',
        '    Received: 1',
        'Tests:       1 failed, 12 passed, 13 total',
      ].join('\n'),
    );

    expect(failure).toEqual({
      kind: 'shown',
      tests: ['settings › reads the default'],
      lines: [
        '● settings › reads the default',
        'expect(received).toBe(expected) // Object.is equality',
        'Expected: 2',
        'Received: 1',
        'Tests: 1 failed, 12 passed, 13 total',
      ],
    });
  });

  it('names the failed tests of pytest and go test', () => {
    expect(
      checkFailureOf(
        [
          'tests/test_ingest.py:12: in test_parse',
          'E       AssertionError: assert 1 == 2',
          'FAILED tests/test_ingest.py::test_parse - AssertionError: assert 1 == 2',
          '==================== 1 failed, 20 passed in 0.31s ====================',
        ].join('\n'),
      ),
    ).toMatchObject({
      kind: 'shown',
      tests: ['tests/test_ingest.py::test_parse'],
    });
    expect(
      checkFailureOf(
        [
          '=== RUN   TestProbe',
          '--- FAIL: TestProbe (0.01s)',
          '    probe_test.go:14: got 500, want 200',
          'FAIL\tusespotlight/probe\t0.020s',
        ].join('\n'),
      ),
    ).toEqual({
      kind: 'shown',
      tests: ['TestProbe'],
      lines: [
        '--- FAIL: TestProbe (0.01s)',
        'probe_test.go:14: got 500, want 200',
        'FAIL usespotlight/probe 0.020s',
      ],
    });
  });

  it('keeps the compiler errors of a check that runs no tests', () => {
    expect(
      checkFailureOf(
        [
          '> api@0.1.0 typecheck',
          '> tsc --noEmit',
          "src/routes/incidents.ts(41,7): error TS2322: Type 'string' is not assignable to type 'number'.",
        ].join('\n'),
      ),
    ).toEqual({
      kind: 'shown',
      tests: [],
      lines: [
        "src/routes/incidents.ts(41,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      ],
    });
  });

  it('names only the listed failed tests when the runner prints no failure headers', () => {
    expect(
      checkFailureOf(
        ['   ✓ reads it', '   × writes it 12ms', '   × deletes it'].join('\n'),
      ),
    ).toEqual({
      kind: 'shown',
      tests: ['writes it', 'deletes it'],
      lines: [],
    });
  });

  it('keeps the last 10 lines when the output shows no failure', () => {
    const output = Array.from(
      { length: 15 },
      (_, index) => ` ✓ passes ${index}`,
    ).join('\n');

    expect(checkFailureOf(output)).toEqual({
      kind: 'unshown',
      tail: Array.from({ length: 10 }, (_, index) => `✓ passes ${index + 5}`),
    });
  });

  it('names two long tests that read the same once cut only once', () => {
    const shared = 'a'.repeat(250);
    const failure = checkFailureOf(
      [`   × ${shared} with 1`, `   × ${shared} with 2`].join('\n'),
    );

    expect(failure).toMatchObject({ kind: 'shown' });
    expect(failure.kind === 'shown' ? failure.tests : []).toHaveLength(1);
  });

  it('keeps the failure counts when many failed tests fill the quote', () => {
    const failure = checkFailureOf(
      [
        ...Array.from(
          { length: 40 },
          (_, index) => `FAIL src/a.test.ts > reads it > case ${index}`,
        ),
        ' Test Files  1 failed (1)',
        '      Tests  40 failed (40)',
      ].join('\n'),
    );

    expect(failure.kind === 'shown' ? failure.lines : []).toHaveLength(30);
    expect((failure.kind === 'shown' ? failure.lines : []).slice(-2)).toEqual([
      'Test Files 1 failed (1)',
      'Tests 40 failed (40)',
    ]);
  });

  it('shows no failure for a passing run that logs an error', () => {
    expect(
      checkFailureOf(
        [
          ' ✓ src/db.test.ts (3 tests) 81ms',
          'Error: connection refused',
          '      Tests  3 passed (3)',
          '      Tests  0 failed | 3 passed (3)',
        ].join('\n'),
      ),
    ).toEqual({
      kind: 'unshown',
      tail: [
        '✓ src/db.test.ts (3 tests) 81ms',
        'Error: connection refused',
        'Tests 3 passed (3)',
        'Tests 0 failed | 3 passed (3)',
      ],
    });
  });

  it.each([
    ['a listed test', '   × writes it 12ms', []],
    [
      'a count of failures',
      ' Tests  1 failed | 2 passed',
      ['Tests 1 failed | 2 passed'],
    ],
    [
      'an error of the compiler',
      'src/a.ts(1,7): error TS2322: no',
      ['src/a.ts(1,7): error TS2322: no'],
    ],
  ])(
    'quotes an error of the run once %s shows that it failed',
    (_what, line, quoted) => {
      expect(
        checkFailureOf(['Error: connection refused', line].join('\n')),
      ).toMatchObject({
        kind: 'shown',
        lines: ['Error: connection refused', ...quoted],
      });
    },
  );

  it('quotes a count once, though the runner prints it again indented', () => {
    const count = '==== 1 failed, 20 passed in 0.31s ====';

    expect(
      checkFailureOf(
        ['FAILED tests/test_a.py::test_b', `  ${count}`, count].join('\n'),
      ),
    ).toMatchObject({ lines: ['FAILED tests/test_a.py::test_b', count] });
  });

  it('keeps the text of a terminal link, and drops its address and every other escape code', () => {
    const bell = String.fromCharCode(7);
    const link = (text: string, end: string) =>
      `${ESC}]8;;https://ci.example.com/1${end}${text}${ESC}]8;;${end}`;

    expect(
      checkFailureOf(
        [
          ` FAIL  ${link('src/a.test.ts > reads it', bell)}`,
          `${ESC}(BAssertionError: see ${link('the report', `${ESC}\\`)}${ESC}[4:3m${ESC}7`,
        ].join('\n'),
      ),
    ).toEqual({
      kind: 'shown',
      tests: ['src/a.test.ts > reads it'],
      lines: [
        'FAIL src/a.test.ts > reads it',
        'AssertionError: see the report',
      ],
    });
  });

  it('loses no text to a link that was never ended', () => {
    const failure = checkFailureOf(
      `${ESC}]8;;https://ci.example.com/1 cut\nFAIL src/a.test.ts > reads it`,
    );

    expect(failure).toMatchObject({ tests: ['src/a.test.ts > reads it'] });
    expect(checkFailureOf(`${ESC}]8;;https://ci.example.com/1 cut`)).toEqual({
      kind: 'unshown',
      tail: ['8;;https://ci.example.com/1 cut'],
    });
  });

  it.each([
    ['× reads it 12ms', 'reads it'],
    ['  ✗ reads 5 ms  3 ms', 'reads 5 ms'],
    ['✕ 7ms', '7ms'],
    ['× waits for 20ms or more', 'waits for 20ms or more'],
  ])('names the test in %j without how long it took', (line, name) => {
    expect(checkFailureOf(line)).toMatchObject({ tests: [name] });
  });

  it.each([
    ['spaces', `a${' '.repeat(65_000)}b`],
    ['spaces in the name of a test', `× a${' '.repeat(65_000)}b`],
    ['arrows before a line separator', `FAIL a${' > b'.repeat(40_000)}\u2028b`],
    ['counts of failed tests', `== ${'1 failed '.repeat(20_000)}`],
  ])('reads a long line of %s quickly', (_, line) => {
    expect(cpuMsOf(() => checkFailureOf(line))).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
