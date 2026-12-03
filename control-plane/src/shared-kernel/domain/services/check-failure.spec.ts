import { checkFailureOf } from '@shared-kernel/domain/services/check-failure';
import fc from 'fast-check';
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

  it('never quotes more than 30 lines of 200 characters, nor more than 10 tests, each once', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 400 })), (lines) => {
        const failure = checkFailureOf(lines.join('\n'));
        const quoted = failure.kind === 'shown' ? failure.lines : failure.tail;
        const tests = failure.kind === 'shown' ? failure.tests : [];

        expect(quoted.length).toBeLessThanOrEqual(30);
        expect(quoted.every((each) => each.length <= 200)).toBe(true);
        expect(quoted.every((each) => !each.includes(ESC))).toBe(true);
        expect(tests.length).toBeLessThanOrEqual(10);
        expect(new Set(tests).size).toBe(tests.length);
        expect(tests.every((each) => each.trim().length > 0)).toBe(true);
      }),
    );
  });
});
