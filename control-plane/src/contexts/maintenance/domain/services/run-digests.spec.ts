import {
  DIGEST_LIMITS,
  DIGEST_SHAPE,
  RunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { InvalidRunDigestError } from '@maintenance/domain/exceptions/invalid-run-digest.error';
import {
  commandOf,
  errorOf,
  runDigestOf,
  UNNAMED_TOOL,
  undigestibleDigestOf,
} from '@maintenance/domain/services/run-digests';
import type {
  AttemptTrail,
  TrailAttempt,
  TrailCall,
  TrailSpend,
} from '@maintenance/domain/value-objects/run-trail';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const at = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);

const call = (change: Partial<TrailCall> = {}): TrailCall => ({
  step: 0,
  server: null,
  tool: 'Bash',
  kind: 'execute',
  title: 'npm test',
  input: JSON.stringify({ command: 'npm test' }),
  output: 'Error: Cannot find module "vitest"',
  failed: true,
  startedAt: at(0),
  ...change,
});

const spent = (
  seconds: number,
  amount: number | null,
  session = 'root',
  currency = 'USD',
): TrailSpend => ({
  at: at(seconds),
  session,
  cost: amount === null ? null : { amount, currency },
});

const attempt = (change: Partial<TrailAttempt> = {}): TrailAttempt => ({
  steps: 10,
  calls: [],
  spending: [],
  ...change,
});

const attemptTrail = (
  trail: TrailAttempt | null,
  number = 1,
): AttemptTrail => ({
  runId: RunId.of('run_1'),
  attempt: number,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  taskId: TaskId.of('task_1'),
  recordedAt: at(60),
  trail,
});

const digestOf = (trail: TrailAttempt, number = 1): RunDigest =>
  runDigestOf(attemptTrail(trail, number), {
    digestedAt: NOW,
    shape: DIGEST_SHAPE,
  });

describe('the digest of a run attempt', () => {
  it('groups the failed calls by tool, command and error kind, and keeps the first failure of each', () => {
    const digest = digestOf(
      attempt({
        steps: 12,
        calls: [
          call({ step: 2, startedAt: at(10) }),
          call({ step: 3, failed: false, output: 'ok' }),
          call({
            step: 5,
            startedAt: at(20),
            output: 'Error: Cannot find module "@acme/ui"',
          }),
          call({
            step: 7,
            startedAt: at(30),
            input: JSON.stringify({ command: 'npm run lint' }),
            output: 'error: 3 problems',
          }),
        ],
        spending: [spent(5, 0.1), spent(15, 0.2), spent(40, 0.5)],
      }),
      2,
    );

    expect(digest.failures).toEqual([
      {
        tool: 'Bash',
        command: 'npm test',
        errorKind: 'Error: Cannot find module "…"',
        errorLine: 'Error: Cannot find module "vitest"',
        calls: 2,
        at: at(10),
        output: 'Error: Cannot find module "vitest"',
        stepsAfter: 9,
        costAfter: { amount: 0.4, currency: 'USD' },
      },
      {
        tool: 'Bash',
        command: 'npm run lint',
        errorKind: 'error: N problems',
        errorLine: 'error: 3 problems',
        calls: 1,
        at: at(30),
        output: 'error: 3 problems',
        stepsAfter: 4,
        costAfter: { amount: 0.3, currency: 'USD' },
      },
    ]);
    expect([
      digest.key,
      digest.state,
      digest.shape,
      digest.recordedAt,
      digest.digestedAt,
    ]).toEqual(['run_1:2', 'digested', DIGEST_SHAPE, at(60), NOW]);
  });

  it('keeps an unreadable digest with no failures for an attempt whose journal cannot be read', () => {
    const digest = runDigestOf(attemptTrail(null), {
      digestedAt: NOW,
      shape: DIGEST_SHAPE,
    });

    expect([digest.state, digest.failures]).toEqual(['unreadable', []]);
  });

  it('keeps an undigestible digest with no failures for an attempt it cannot digest', () => {
    const digest = undigestibleDigestOf(attemptTrail(null, 2), {
      digestedAt: NOW,
      shape: DIGEST_SHAPE,
    });

    expect([
      digest.key,
      digest.state,
      digest.failures,
      digest.recordedAt,
    ]).toEqual(['run_1:2', 'undigestible', [], at(60)]);
  });

  it('keeps failed tool calls only in a digested digest', () => {
    const failures = digestOf(attempt({ calls: [call()] })).failures;

    for (const state of ['unreadable', 'undigestible'] as const) {
      expect(() =>
        RunDigest.of({
          ...attemptTrail(null),
          state,
          shape: DIGEST_SHAPE,
          failures,
          digestedAt: NOW,
        }),
      ).toThrow(InvalidRunDigestError);
    }
  });

  it('keeps no failure for an attempt whose calls all ended well, were refused or never ended', () => {
    expect(
      digestOf(attempt({ calls: [call({ failed: false })] })).failures,
    ).toEqual([]);
  });

  it('names a server tool by its server and tool, with no command', () => {
    const failure = firstOf(
      digestOf(
        attempt({
          calls: [
            call({
              server: 'linear',
              tool: 'get_issue',
              kind: null,
              title: 'get_issue',
              output: 'Not found',
            }),
          ],
        }),
      ).failures,
    );

    expect([failure?.tool, failure?.command]).toEqual([
      'linear/get_issue',
      null,
    ]);
  });

  it('names a call with no tool name the unnamed tool, and keeps it', () => {
    const failure = firstOf(
      digestOf(
        attempt({
          calls: [call({ server: ' ', tool: '  ', kind: null })],
        }),
      ).failures,
    );

    expect(failure?.tool).toBe(UNNAMED_TOOL);
  });

  it('counts the steps after the first failure in its own attempt', () => {
    const failure = firstOf(
      digestOf(
        attempt({ steps: 4, calls: [call({ step: 3 }), call({ step: 1 })] }),
      ).failures,
    );

    expect([failure?.calls, failure?.stepsAfter]).toEqual([2, 0]);
  });

  it('adds up the cost every session spent after the failure, and knows none when a session has no reading before it, a reading has no cost or the currencies differ', () => {
    const costOf = (spending: TrailSpend[]) =>
      firstOf(
        digestOf(attempt({ calls: [call({ startedAt: at(10) })], spending }))
          .failures,
      )?.costAfter;

    expect(
      costOf([
        spent(5, 0.1),
        spent(6, 0.05, 'child'),
        spent(20, 0.3),
        spent(30, 0.15, 'child'),
      ]),
    ).toEqual({ amount: 0.3, currency: 'USD' });
    expect(
      costOf([spent(5, 0.1), spent(20, 0.3), spent(30, 0.15, 'child')]),
    ).toBeNull();
    expect(costOf([spent(5, 0.1), spent(20, null)])).toBeNull();
    expect(costOf([spent(5, 0.1), spent(20, 0.3, 'root', 'EUR')])).toBeNull();
    expect(costOf([])).toBeNull();
  });

  it('keeps the first kinds of failure up to the cap and counts every later call of a kept kind', () => {
    const calls = Array.from(
      { length: DIGEST_LIMITS.failures + 5 },
      (_, index) =>
        call({
          startedAt: at(index),
          output: `Error: kind ${'x'.repeat(index)}`,
        }),
    );
    const digest = digestOf(
      attempt({
        calls: [...calls, call({ startedAt: at(99), output: 'Error: kind ' })],
      }),
    );

    expect(digest.failures).toHaveLength(DIGEST_LIMITS.failures);
    expect(firstOf(digest.failures)?.calls).toBe(2);
  });

  it('digests any attempt without throwing, within the caps, the same way every time', () => {
    const text = fc.oneof(fc.string(), fc.string({ unit: 'binary' }));
    const drawnCall = fc.record({
      step: fc.integer({ min: -5, max: 60 }),
      server: fc.option(text),
      tool: text,
      kind: fc.option(fc.oneof(fc.constant('execute'), text)),
      title: text,
      input: fc.option(
        fc.oneof(
          text,
          text.map((command) => JSON.stringify({ command })),
        ),
      ),
      output: fc.option(text),
      failed: fc.boolean(),
      startedAt: fc.date(),
    });
    const drawnSpend = fc.record({
      at: fc.date(),
      session: fc.constantFrom('root', 'child', ''),
      cost: fc.option(
        fc.record({
          amount: fc.double(),
          currency: fc.constantFrom('USD', 'EUR', ''),
        }),
      ),
    });

    fc.assert(
      fc.property(
        fc.record({
          steps: fc.oneof(fc.integer({ min: -5, max: 200 }), fc.double()),
          calls: fc.array(drawnCall, { maxLength: 40 }),
          spending: fc.array(drawnSpend, { maxLength: 10 }),
        }),
        (drawn) => {
          const digest = digestOf(drawn);
          const failed = drawn.calls.filter((each) => each.failed).length;
          const counted = digest.failures.reduce(
            (sum, each) => sum + each.calls,
            0,
          );

          expect(RunDigest.restored(digest)).toEqual(digest);
          expect(digestOf(drawn)).toEqual(digest);
          expect(
            digest.failures.length < DIGEST_LIMITS.failures
              ? counted === failed
              : counted <= failed,
          ).toBe(true);
        },
      ),
    );
  });
});

const passingCases = (count: number): string[] =>
  Array.from(
    { length: count },
    (_, index) => ` ✓ src/case-${index}.test.ts (3 tests) ${index + 2}ms`,
  );

const vitestRun = (input: {
  passing: number;
  failure: string;
  file?: string;
}): string =>
  [
    '> api@1.0.0 test',
    '> vitest run',
    '',
    ' RUN  v3.2.4 /work/api',
    '',
    ...passingCases(input.passing),
    ` ❯ ${input.file ?? 'src/sum.test.ts'} (2 tests | 1 failed) 5ms`,
    '   × adds 4ms',
    '',
    '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯',
    '',
    ` FAIL  ${input.file ?? 'src/sum.test.ts'} > adds`,
    input.failure,
    '',
    ` ❯ ${input.file ?? 'src/sum.test.ts'}:5:17`,
    '      5|   expect(sum(1, 1)).toBe(3);',
    '',
    ` Test Files  1 failed | ${input.passing} passed (${input.passing + 1})`,
    `      Tests  1 failed | ${input.passing * 3 + 1} passed (${input.passing * 3 + 2})`,
    '   Start at  10:00:00',
    `   Duration  ${input.passing * 7 + 300}ms`,
    '',
    'npm error Lifecycle script `test` failed with error:',
    'npm error code 1',
    'npm error path /work/api',
    'npm error command failed',
    'npm error command sh -c vitest run',
  ].join('\n');

const pytestRun = (input: { passing: number; test: string }): string =>
  [
    '============================= test session starts ==============================',
    'platform linux -- Python 3.12.1, pytest-8.3.2, pluggy-1.5.0',
    'rootdir: /work/api',
    `collected ${input.passing + 1} items`,
    '',
    ...Array.from(
      { length: Math.ceil(input.passing / 50) },
      (_, index) => `tests/test_${index}.py ${'.'.repeat(50)} [${index}%]`,
    ),
    'tests/test_sum.py F                                                      [100%]',
    '',
    '=================================== FAILURES ===================================',
    `___________________________________ ${input.test} ___________________________________`,
    '',
    `    def ${input.test}():`,
    '>       assert add(1, 1) == 3',
    'E       assert 2 == 3',
    '',
    'tests/test_sum.py:4: AssertionError',
    '=========================== short test summary info ============================',
    `FAILED tests/test_sum.py::${input.test} - assert 2 == 3`,
    `========================= 1 failed, ${input.passing} passed in ${(input.passing / 100).toFixed(2)}s ==========================`,
  ].join('\n');

const trailed = (output: string, most = 2_000): string => {
  if (output.length <= most) {
    return output;
  }

  const tail = output.slice(output.indexOf('\n', output.length - 1_600) + 1);
  const head = output.slice(0, output.lastIndexOf('\n', 300) + 1);

  return `${head}… 99 lines omitted …\n${tail}`;
};

describe('the error of a failed call', () => {
  it('gives one kind to one failing vitest suite, however long its output and whatever its counts', () => {
    const failure = 'AssertionError: expected 2 to be 3 // Object.is equality';
    const outputs = [2, 40, 400].map((passing) =>
      trailed(vitestRun({ passing, failure })),
    );

    expect(vitestRun({ passing: 400, failure }).length).toBeGreaterThan(4_000);
    expect(new Set(outputs.map((each) => errorOf(each).kind))).toEqual(
      new Set(['AssertionError: expected N to be N … Object.is equality']),
    );
    expect(
      errorOf(
        trailed(
          vitestRun({
            passing: 400,
            failure: 'Error: Cannot find module "vitest"',
          }),
        ),
      ).kind,
    ).toBe('Error: Cannot find module "…"');
  });

  it('gives one kind to one failing pytest test, however many tests passed, and keeps other tests apart', () => {
    const kinds = [3, 120, 5_000].map(
      (passing) =>
        errorOf(trailed(pytestRun({ passing, test: 'test_add' }))).kind,
    );

    expect(
      pytestRun({ passing: 5_000, test: 'test_add' }).length,
    ).toBeGreaterThan(4_000);
    expect(new Set(kinds)).toEqual(
      new Set(['FAILED …::test_add - assert N == N']),
    );
    expect(errorOf(pytestRun({ passing: 3, test: 'test_sub' })).kind).toBe(
      'FAILED …::test_sub - assert N == N',
    );
  });

  it('gives one kind to the same npm failure from npm 6 and npm 10, and keeps other codes apart', () => {
    const today = [
      'npm error code E404',
      'npm error 404 Not Found - GET https://registry.npmjs.org/left-padd - Not found',
      "npm error 404  'left-padd@*' is not in this registry.",
      'npm error A complete log of this run can be found in: /root/.npm/_logs/2026-11-30T10_00_00_000Z-debug-0.log',
    ].join('\n');
    const before = today.replaceAll('npm error', 'npm ERR!');

    expect(errorOf(today).kind).toBe('npm error code E404');
    expect(errorOf(before).kind).toBe('npm error code E404');
    expect(
      errorOf('npm error code ERESOLVE\nnpm error ERESOLVE could not resolve')
        .kind,
    ).toBe('npm error code ERESOLVE');
  });

  it('reads a test summary as one kind whatever its counts, below any error line', () => {
    const kinds = [
      'Tests 3 failed (5)',
      'Tests 1 failed | 4 passed (5)',
      '      Tests  2 failed | 10 passed | 1 skipped (13)',
    ].map((each) => errorOf(each).kind);

    expect(new Set(kinds)).toEqual(new Set(['Tests failed']));
    expect(
      new Set(
        [
          '2 failed, 3 passed in 1.2s',
          '=== 1 failed, 40 passed in 0.50s ===',
        ].map((each) => errorOf(each).kind),
      ),
    ).toEqual(new Set(['failed']));
    expect(errorOf('Error: boom\nTests 1 failed (1)').kind).toBe('Error: boom');
  });

  it('never takes the omitted-lines mark of a cut output', () => {
    expect(errorOf('starting\n… 120 lines omitted …\ndone').kind).toBe(
      'starting',
    );
  });

  it('keeps the tail of a long output, from a whole line, as the example', () => {
    const output = trailed(
      vitestRun({
        passing: 400,
        failure: 'AssertionError: expected 2 to be 3',
      }),
    );
    const digest = digestOf(attempt({ calls: [call({ output })] }));
    const kept = digest.failures[0]?.output ?? '';

    expect(kept.length).toBeLessThanOrEqual(DIGEST_LIMITS.output);
    expect(kept).toContain('AssertionError: expected 2 to be 3');
    expect(kept.endsWith('npm error command sh -c vitest run')).toBe(true);
    expect(kept.startsWith('…\n')).toBe(true);
    expect(output.split('\n').map((each) => each.trim())).toContain(
      kept.split('\n')[1],
    );
  });

  it('takes the last exception line of a Python traceback', () => {
    expect(
      errorOf(
        [
          'Traceback (most recent call last):',
          '  File "/work/api/app.py", line 12, in <module>',
          '    main()',
          "ModuleNotFoundError: No module named 'requests'",
        ].join('\n'),
      ),
    ).toEqual({
      kind: 'ModuleNotFoundError: No module named "…"',
      line: "ModuleNotFoundError: No module named 'requests'",
    });
  });

  it('skips the banners of npm scripts and vitest, and the exit code', () => {
    expect(
      errorOf(
        [
          '> api@1.2.0 test',
          '> vitest run',
          '',
          ' RUN  v5.1.2 /work/api',
          'Exit code 1',
          'Cannot install package "vitest"',
        ].join('\n'),
      ).kind,
    ).toBe('Cannot install package "…"');
    expect(
      errorOf('> api@1.2.0 build\n RUN  v5.1.2 /work/api\nhello').kind,
    ).toBe('hello');
  });

  it('prefers the last line that looks like an error over the npm wrapper lines', () => {
    expect(
      errorOf(
        [
          'Error: connect ECONNREFUSED 127.0.0.1:5432',
          'npm error Lifecycle script `db:migrate` failed with error:',
          'npm error code 1',
        ].join('\n'),
      ).kind,
    ).toBe('Error: connect ECONNREFUSED N:N');
  });

  it('gives one kind for the same error with other SHAs, IDs, times, durations, ports and line numbers', () => {
    const kinds = [
      'Error: commit 3f9a2c1d not found at 2026-11-28T09:15:02.123Z after 5000ms on :5432 line 12 (run 6f1c2a8e-1b2c-4d3e-8f90-123456789abc)',
      'Error: commit 0be71aa4f2 not found at 2026-11-30T10:00:00Z after 120ms on :5433 line 8 (run 0a1b2c3d-1111-4222-8333-444455556666)',
    ].map((each) => errorOf(each).kind);

    expect(new Set(kinds).size).toBe(1);
  });

  it('keeps distinct error codes apart', () => {
    expect(errorOf('error TS2322: Type is wrong').kind).not.toBe(
      errorOf('error TS2345: Type is wrong').kind,
    );
  });

  it('says there was no output when there was none', () => {
    expect(errorOf(null)).toEqual({ kind: 'No output', line: 'No output' });
    expect(errorOf('```\n\n```').kind).toBe('No output');
  });

  it('leaves out the paths, quoted names and numbers that change from run to run', () => {
    expect(
      errorOf(
        "\u001b[31mError: ENOENT: no such file or directory, open '/work/acme/api/settings.ts'\u001b[0m",
      ).kind,
    ).toBe('Error: ENOENT: no such file or directory, open "…"');
    expect(errorOf('src/a.ts(12,5): error TS2322: Type is wrong').kind).toBe(
      '…(N,N): error TS2322: Type is wrong',
    );
  });
});

describe('the command of a shell call', () => {
  it('takes the program and its plain words after the cd and the assignments', () => {
    expect(
      commandOf(
        JSON.stringify({ command: 'cd web && CI=1 npx vitest run src' }),
        'x',
      ),
    ).toBe('vitest run src');
    expect(commandOf(null, '/usr/bin/git push --force origin')).toBe(
      'git push',
    );
    expect(commandOf(JSON.stringify({ command: 'npm test' }), 'x')).toBe(
      'npm test',
    );
  });

  it('strips timeout, env, nice and xargs', () => {
    expect(commandOf(null, 'timeout 300 npm run db:migrate')).toBe(
      'npm run db:migrate',
    );
    expect(commandOf(null, 'timeout -s KILL 5m make build')).toBe('make build');
    expect(commandOf(null, 'env -i NODE_ENV=test FOO=1 npm test')).toBe(
      'npm test',
    );
    expect(commandOf(null, 'nice -n 10 cargo build')).toBe('cargo build');
    expect(commandOf(null, 'xargs -n 1 prettier --check')).toBe('prettier');
    expect(commandOf(null, 'xargs -I {} rm {}')).toBe('rm');
  });

  it('takes the module of python -m and the package of npx', () => {
    expect(commandOf(null, 'python3 -m pytest tests')).toBe('pytest tests');
    expect(commandOf(null, 'python -m pip install requests')).toBe(
      'pip install requests',
    );
    expect(commandOf(null, 'npx -y prisma@5.1.0 migrate deploy')).toBe(
      'prisma migrate deploy',
    );
    expect(commandOf(null, 'npx @playwright/test test')).toBe(
      '@playwright/test test',
    );
  });

  it('has no command when there is no program', () => {
    expect(commandOf(null, 'cd web')).toBeNull();
    expect(commandOf(null, '   ')).toBeNull();
  });
});
