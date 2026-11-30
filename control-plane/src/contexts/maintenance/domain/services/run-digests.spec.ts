import {
  DIGEST_LIMITS,
  LOOP_LENGTH,
  RunDigest,
  type ToolFailure,
  type ToolLoop,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { InvalidRunDigestError } from '@maintenance/domain/exceptions/invalid-run-digest.error';
import {
  errorOf as errorOfTrail,
  runDigestOf,
  undigestibleDigestOf,
} from '@maintenance/domain/services/run-digests';
import { commandOf } from '@maintenance/domain/services/shell-commands';
import { UNNAMED_TOOL } from '@maintenance/domain/services/trail-calls';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type {
  AttemptTrail,
  CallOutput,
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

const printedAs = (printed: string): CallOutput => ({
  head: printed,
  omittedLines: 0,
  tail: '',
  failureLines: printed.split('\n'),
});

const call = (
  change: Partial<Omit<TrailCall, 'output'>> & {
    readonly output?: string | null;
  } = {},
): TrailCall => {
  const printed =
    change.output === undefined
      ? 'Error: Cannot find module "vitest"'
      : change.output;

  return {
    step: 0,
    journalStep: 0,
    subagentId: null,
    server: null,
    tool: 'Bash',
    kind: 'execute',
    title: 'npm test',
    paths: [],
    input: JSON.stringify({ command: 'npm test' }),
    inputCut: false,
    failed: true,
    startedAt: at(0),
    ...change,
    output: printed === null ? null : printedAs(printed),
  };
};

const errorOf = (printed: string | null) =>
  errorOfTrail(printed === null ? null : printedAs(printed));

const spent = (
  seconds: number,
  amount: number | null,
  session = 'root',
  currency = 'USD',
): TrailSpend => ({
  at: at(seconds),
  session,
  subagentId: session === 'root' ? null : session,
  cost: amount === null ? null : { amount, currency },
});

const attempt = (change: Partial<TrailAttempt> = {}): TrailAttempt => ({
  steps: 10,
  calls: [],
  spending: [],
  timing: null,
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
          droppedKinds: 0,
          loops: [],
          droppedLoopKinds: 0,
          setup: null,
          earlyReads: null,
          wastedLookups: null,
          digestedAt: NOW,
        }),
      ).toThrow(InvalidRunDigestError);
    }
  });

  it('drops kinds of failed tool calls only once it keeps as many as it can', () => {
    const digested = (failures: readonly ToolFailure[], droppedKinds: number) =>
      RunDigest.of({
        ...attemptTrail(null),
        state: 'digested',
        shape: DIGEST_SHAPE,
        failures,
        droppedKinds,
        loops: [],
        droppedLoopKinds: 0,
        setup: null,
        earlyReads: {
          reads: [],
          droppedReads: 0,
          changed: true,
          calls: 0,
          cost: null,
        },
        wastedLookups: { pairs: [], droppedPairs: 0 },
        digestedAt: NOW,
      });
    const kept = digestOf(
      attempt({
        calls: Array.from({ length: DIGEST_LIMITS.failures }, (_, index) =>
          call({ output: `Error: kind ${'x'.repeat(index)}` }),
        ),
      }),
    ).failures;

    expect(digested(kept, 3).droppedKinds).toBe(3);
    expect(() => digested(kept.slice(1), 1)).toThrow(InvalidRunDigestError);
    expect(() => digested(kept, -1)).toThrow(InvalidRunDigestError);
    expect(() => digested(kept, 1.5)).toThrow(InvalidRunDigestError);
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

  it('keeps the first kinds of failure up to the cap, counts every later call of a kept kind, and counts the kinds it drops', () => {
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
        calls: [
          ...calls,
          call({ startedAt: at(99), output: 'Error: kind ' }),
          call({
            startedAt: at(100),
            output: `Error: kind ${'x'.repeat(DIGEST_LIMITS.failures)}`,
          }),
        ],
      }),
    );

    expect(digest.failures).toHaveLength(DIGEST_LIMITS.failures);
    expect(firstOf(digest.failures)?.calls).toBe(2);
    expect(digest.droppedKinds).toBe(5);
    expect(digestOf(attempt({ calls: calls.slice(0, 3) })).droppedKinds).toBe(
      0,
    );
  });

  it('digests any attempt without throwing, within the caps, the same way every time', () => {
    const text = fc.oneof(fc.string(), fc.string({ unit: 'binary' }));
    const drawnCall = fc.record({
      step: fc.integer({ min: -5, max: 60 }),
      journalStep: fc.nat({ max: 3_000_000 }),
      subagentId: fc.constantFrom(null, 'child_1'),
      server: fc.option(text),
      tool: text,
      kind: fc.option(
        fc.oneof(
          fc.constantFrom(
            'execute',
            'read',
            'search',
            'edit',
            'delete',
            'move',
          ),
          text,
        ),
      ),
      title: text,
      paths: fc.array(fc.oneof(text, fc.constant('/workspace/repo/a.ts')), {
        maxLength: 3,
      }),
      input: fc.option(
        fc.oneof(
          text,
          text.map((command) => JSON.stringify({ command })),
        ),
      ),
      inputCut: fc.boolean(),
      output: fc.option(
        fc.record({
          head: text,
          omittedLines: fc.integer({ min: 0, max: 500 }),
          tail: text,
          failureLines: fc.array(text, { maxLength: 4 }),
        }),
      ),
      failed: fc.boolean(),
      startedAt: fc.date(),
    });
    const drawnSpend = fc.record({
      at: fc.date(),
      session: fc.constantFrom('root', 'child', ''),
      subagentId: fc.constantFrom(null, 'child'),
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
          timing: fc.option(
            fc.record({
              startedAt: fc.date(),
              readyAt: fc.option(fc.date()),
              agentEndedAt: fc.option(fc.date()),
              setupSteps: fc.array(
                fc.record({
                  name: fc.constantFrom(
                    'setup',
                    'prepare',
                    '',
                    ' ',
                    'x'.repeat(90),
                  ),
                  ms: fc.oneof(
                    fc.integer({ min: -5, max: 10_000 }),
                    fc.double(),
                  ),
                }),
                { maxLength: 15 },
              ),
            }),
          ),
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
              ? counted === failed && digest.droppedKinds === 0
              : counted + digest.droppedKinds <= failed,
          ).toBe(true);
        },
      ),
    );
  });
});

describe('the error of a failed call', () => {
  it('never lets a command wrapper line outrank the real failure', () => {
    const wrapper = 'Error: Command failed with exit code 1: vitest run';

    expect(
      errorOf(` FAIL  src/sum.test.ts > adds\nAssertionError: x\n${wrapper}`)
        .kind,
    ).toBe('FAIL src/sum.test.ts > adds');
    expect(errorOf(`Error: Cannot find module "vitest"\n${wrapper}`).kind).toBe(
      'Error: Cannot find module "…"',
    );
    expect(errorOf(wrapper).kind).toBe(
      'Error: Command failed with exit code N: vitest run',
    );
  });

  it('reads a test summary as one kind whatever its counts, below any error line, and never a summary with nothing failing', () => {
    const kinds = [
      'Tests 3 failed (5)',
      'Tests 1 failed | 4 passed (5)',
      '      Tests  2 failed | 10 passed | 1 skipped (13)',
    ].map((each) => errorOf(each).kind);

    expect(new Set(kinds)).toEqual(new Set(['Tests failed']));
    expect(
      new Set(
        ['2 failed, 3 passed in 1.2s', '1 failed, 40 passed in 0.50s'].map(
          (each) => errorOf(each).kind,
        ),
      ),
    ).toEqual(new Set(['failed']));
    expect(errorOf('Error: boom\nTests 1 failed (1)').kind).toBe('Error: boom');
    expect(errorOf('0 errors, 0 warnings\nBuild stopped').kind).toBe(
      'Build stopped',
    );
  });

  it('reads the lines the trail kept around what it omitted, and nothing in between', () => {
    expect(
      errorOfTrail({
        head: 'starting',
        omittedLines: 120,
        tail: 'done',
        failureLines: [],
      }).kind,
    ).toBe('starting');
  });

  it('keeps the tail of a long output, from a whole line, as the example', () => {
    const passing = Array.from(
      { length: 400 },
      (_, index) => ` ✓ src/case-${index}.test.ts (3 tests) ${index + 2}ms`,
    );
    const output: CallOutput = {
      head: passing.slice(0, 5).join('\n'),
      omittedLines: 375,
      tail: [
        ...passing.slice(380),
        ' FAIL  src/sum.test.ts > adds',
        'AssertionError: expected 2 to be 3',
        'npm error command sh -c vitest run',
      ].join('\n'),
      failureLines: [' FAIL  src/sum.test.ts > adds'],
    };
    const digest = digestOf(attempt({ calls: [{ ...call(), output }] }));
    const kept = digest.failures[0]?.output ?? '';

    expect(kept.length).toBeLessThanOrEqual(DIGEST_LIMITS.output);
    expect(kept).toContain('AssertionError: expected 2 to be 3');
    expect(kept.endsWith('npm error command sh -c vitest run')).toBe(true);
    expect(kept.startsWith('…\n')).toBe(true);
    expect(output.tail.split('\n').map((each) => each.trim())).toContain(
      kept.split('\n')[1],
    );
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

  it('gives one kind for the same error with other SHAs, IDs, times, durations, ports and line numbers', () => {
    const kinds = [
      'Error: commit 3f9a2c1d not found at 2026-11-28T09:15:02.123Z after 5000ms on :5432 line 12 (run 6f1c2a8e-1b2c-4d3e-8f90-123456789abc)',
      'Error: commit 0be71aa4f2 not found at 2026-11-30T10:00:00Z after 120ms on :5433 line 8 (run 0a1b2c3d-1111-4222-8333-444455556666)',
    ].map((each) => errorOf(each).kind);

    expect(new Set(kinds).size).toBe(1);
  });

  it('keeps test names apart that differ only by a number', () => {
    expect(errorOf('--- FAIL: TestParse/2_items (0.01s)').kind).toBe(
      '--- FAIL: TestParse/2_items',
    );
    expect(errorOf('  ● parser › parses 2 items').kind).not.toBe(
      errorOf('  ● parser › parses 3 items').kind,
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
      'error TS2322: Type is wrong',
    );
  });
});

const shell = (command: string): string | null =>
  commandOf(JSON.stringify({ command }));

describe('the command of a shell call', () => {
  it('takes the program and its plain words after the cd and the assignments', () => {
    expect(shell('cd web && CI=1 npx vitest run src')).toBe('vitest run src');
    expect(shell('/usr/bin/git push --force origin')).toBe('git push');
    expect(shell('npm test')).toBe('npm test');
  });

  it('strips timeout, env, nice and xargs', () => {
    expect(shell('timeout 300 npm run db:migrate')).toBe('npm run db:migrate');
    expect(shell('timeout -s KILL 5m make build')).toBe('make build');
    expect(shell('env -i NODE_ENV=test FOO=1 npm test')).toBe('npm test');
    expect(shell('nice -n 10 cargo build')).toBe('cargo build');
    expect(shell('xargs -n 1 prettier --check')).toBe('prettier');
    expect(shell('xargs -I {} rm {}')).toBe('rm');
  });

  it('takes the module of python -m and the package of npx', () => {
    expect(shell('python3 -m pytest tests')).toBe('pytest tests');
    expect(shell('python -m pip install requests')).toBe(
      'pip install requests',
    );
    expect(shell('npx -y prisma@5.1.0 migrate deploy')).toBe(
      'prisma migrate deploy',
    );
    expect(shell('npx @playwright/test test')).toBe('@playwright/test test');
  });

  it('has no command when the call names no command, whatever its title', () => {
    expect(commandOf(null)).toBeNull();
    expect(
      commandOf(JSON.stringify({ description: 'run the tests' })),
    ).toBeNull();
    expect(commandOf('npm test')).toBeNull();
    expect(
      digestOf(attempt({ calls: [call({ input: null, title: '`npm test`' })] }))
        .failures[0]?.command,
    ).toBeNull();
    expect(
      digestOf(attempt({ calls: [call({ input: null, title: 'Terminal' })] }))
        .failures[0]?.command,
    ).toBeNull();
  });

  it('has no command when there is no program', () => {
    expect(shell('cd web')).toBeNull();
    expect(shell('   ')).toBeNull();
  });
});

const ran = (
  command: string,
  change: Partial<Omit<TrailCall, 'output'>> = {},
): TrailCall =>
  call({
    failed: false,
    output: 'ok',
    title: command,
    input: JSON.stringify({ command }),
    ...change,
  });

const loopsIn = (
  calls: readonly TrailCall[],
  change: Partial<TrailAttempt> = {},
): readonly ToolLoop[] => digestOf(attempt({ calls, ...change })).loops;

const onlyLoopIn = (
  calls: readonly TrailCall[],
  change: Partial<TrailAttempt> = {},
): ToolLoop => {
  const loops = loopsIn(calls, change);

  expect(loops).toHaveLength(1);
  return loops[0];
};

const inSteps = (calls: readonly TrailCall[]): TrailCall[] =>
  calls.map((each, index) => ({
    ...each,
    step: index + 1,
    startedAt: at((index + 1) * 10),
  }));

describe('the loops of a run attempt', () => {
  it('keeps a loop of 3 or more calls in a row of one tool with one input, with its calls and cost', () => {
    const loops = loopsIn(
      inSteps([
        ran('npm ci'),
        ran('npm test'),
        ran('npm test'),
        ran('npm test'),
        ran('npm test'),
        ran('git status'),
      ]),
      {
        steps: 8,
        spending: [spent(15, 0.1), spent(25, 0.2), spent(45, 0.45)],
      },
    );

    expect(loops).toEqual([
      {
        tool: 'Bash',
        command: 'npm test',
        input: JSON.stringify({ command: 'npm test' }),
        inputKey: JSON.stringify({ command: 'npm test' }),
        occurrences: 1,
        longest: 4,
        calls: 4,
        at: at(20),
        cost: { amount: 0.35, currency: 'USD' },
      },
    ]);
  });

  it("ends the cost of a loop at its own agent's next call, or at its own last call, so the closing reply does not count", () => {
    const loop = onlyLoopIn(
      inSteps([
        ran('npm ci'),
        ran('npm test'),
        ran('npm test'),
        ran('npm test'),
      ]),
      { spending: [spent(15, 0.1), spent(35, 0.3), spent(60, 0.7)] },
    );
    const child = (command: string) => ran(command, { subagentId: 'child_1' });

    expect(loop.cost).toEqual({ amount: 0.2, currency: 'USD' });
    expect(
      onlyLoopIn(
        inSteps([
          child('npm test'),
          child('npm test'),
          child('npm test'),
          ran('git status'),
          ran('git diff'),
          child('git status'),
        ]),
        {
          spending: [
            spent(5, 0.01, 'child_1'),
            spent(25, 0.05, 'child_1'),
            spent(45, 0.07, 'child_1'),
            spent(65, 0.2, 'child_1'),
          ],
        },
      ).cost,
    ).toEqual({ amount: 0.06, currency: 'USD' });
  });

  it('counts only the spend of the session that looped', () => {
    const child = (command: string) => ran(command, { subagentId: 'child_1' });
    const spending = [
      spent(5, 0.1),
      spent(5, 0.01, 'child_1'),
      spent(25, 0.2),
      spent(25, 0.05, 'child_1'),
      spent(45, 0.9),
      spent(45, 0.07, 'child_1'),
    ];

    expect(
      onlyLoopIn(
        inSteps([
          ran('npm test'),
          ran('npm test'),
          ran('npm test'),
          ran('git status'),
        ]),
        { spending },
      ).cost,
    ).toEqual({ amount: 0.1, currency: 'USD' });
    expect(
      onlyLoopIn(
        inSteps([
          child('npm test'),
          child('npm test'),
          child('npm test'),
          ran('git status'),
        ]),
        { spending },
      ).cost,
    ).toEqual({ amount: 0.04, currency: 'USD' });
  });

  it('finds no loop in fewer than 3 calls in a row, or when a different call comes in between', () => {
    expect(loopsIn(inSteps([ran('npm test'), ran('npm test')]))).toEqual([]);
    expect(
      loopsIn(
        inSteps([
          ran('npm test'),
          ran('npm test'),
          ran('cat package.json'),
          ran('npm test'),
          ran('npm test'),
        ]),
      ),
    ).toEqual([]);
    expect(
      loopsIn(
        inSteps([
          ran('npm test'),
          ran('npm test', { tool: 'Read', kind: 'read' }),
          ran('npm test'),
        ]),
      ),
    ).toEqual([]);
  });

  it('counts each loop of one kind, its longest length and every call in them', () => {
    const loop = onlyLoopIn(
      inSteps([
        ran('npm test'),
        ran('npm test'),
        ran('npm test'),
        ran('git diff'),
        ran('npm test'),
        ran('npm test'),
        ran('npm test'),
        ran('npm test'),
        ran('npm test'),
      ]),
    );

    expect([loop.occurrences, loop.longest, loop.calls, loop.at]).toEqual([
      2,
      5,
      8,
      at(10),
    ]);
  });

  it('counts failed and finished calls alike, in the order of the trail', () => {
    const loop = onlyLoopIn(
      inSteps([
        ran('npm test', { failed: true }),
        ran('npm test'),
        ran('npm test', { failed: true }),
        ran('git diff'),
      ]),
    );

    expect([loop.longest, loop.calls]).toEqual([3, 3]);
  });

  it('breaks loops per agent, so a subagent loop under one parent step stays apart from the root loop around it', () => {
    const child = (command: string) => ran(command, { subagentId: 'child_1' });
    const loops = loopsIn(
      inSteps([
        ran('npm test'),
        child('npm test'),
        ran('npm test'),
        child('npm test'),
        child('cat a.ts'),
        ran('npm test'),
        child('npm test'),
      ]).map((each, index) =>
        each.subagentId === null ? each : { ...each, step: 2 + (index % 2) },
      ),
    );

    expect(
      loops.map((each) => [each.occurrences, each.longest, each.calls]),
    ).toEqual([[1, 3, 3]]);
    expect(
      loopsIn(
        inSteps([
          child('npm test'),
          ran('git diff'),
          child('npm test'),
          ran('git diff'),
          child('npm test'),
        ]),
      ).map((each) => [each.command, each.occurrences, each.longest]),
    ).toEqual([['npm test', 1, 3]]);
  });

  it('joins calls whose inputs differ only in spaces, a shell description or a timestamp, but keeps different ids, commits and offsets apart', () => {
    const loop = onlyLoopIn(
      inSteps([
        ran('gh run list --created 2026-11-29T10:00:00Z'),
        ran('gh  run list --created 2026-11-29T10:04:31Z '),
        ran('gh run list --created 2026-11-29T10:09:02Z', {
          input: JSON.stringify({
            description: 'Look again',
            command: 'gh run list --created 2026-11-29T10:09:02Z',
          }),
        }),
      ]),
    );

    expect([loop.longest, loop.inputKey]).toEqual([
      3,
      JSON.stringify({ command: 'gh run list --created <time>' }),
    ]);
    expect(loop.input).toBe(
      JSON.stringify({ command: 'gh run list --created 2026-11-29T10:00:00Z' }),
    );

    const read = (offset: number) =>
      ran('', {
        tool: 'Read',
        kind: 'read',
        input: JSON.stringify({ file_path: 'api/big.ts', offset, limit: 2000 }),
      });

    for (const different of [
      [
        ran('gh run view 1795000001 --log'),
        ran('gh run view 1795000002 --log'),
        ran('gh run view 1795000003 --log'),
      ],
      [
        ran('git show 3f2a9c1e'),
        ran('git show a79555f28'),
        ran('git show 0b1c2d3e4'),
      ],
      [read(10_000), read(12_000), read(14_000)],
      [
        ran('sed -n 1,40p src/a.ts'),
        ran('sed -n 41,80p src/a.ts'),
        ran('sed -n 81,120p src/a.ts'),
      ],
    ]) {
      expect(loopsIn(inSteps(different))).toEqual([]);
    }
  });

  it('never joins a call whose input the trail cut at its limit', () => {
    const long = `cat ${'x'.repeat(3_000)}`;

    expect(
      loopsIn(
        inSteps([
          ran(long, { inputCut: true }),
          ran(long, { inputCut: true }),
          ran(long, { inputCut: true }),
        ]),
      ),
    ).toEqual([]);
  });

  it('keeps the first kinds of loop up to the cap, counts every later loop of a kept kind, and counts the kinds it drops', () => {
    const loopOf = (command: string) => [
      ran(command),
      ran(command),
      ran(command),
      ran('git status'),
    ];
    const kinds = Array.from(
      { length: DIGEST_LIMITS.loops + 4 },
      (_, index) => `cat file-${'x'.repeat(index)}`,
    );
    const digest = digestOf(
      attempt({
        calls: inSteps([
          ...kinds.flatMap(loopOf),
          ...loopOf('cat file-'),
          ...loopOf(`cat file-${'x'.repeat(DIGEST_LIMITS.loops)}`),
        ]),
      }),
    );

    expect(digest.loops).toHaveLength(DIGEST_LIMITS.loops);
    expect(firstOf(digest.loops)?.occurrences).toBe(2);
    expect(digest.droppedLoopKinds).toBe(4);
  });

  it('keeps loops only in a digested digest, within the caps, and only of 3 or more calls', () => {
    const loop = onlyLoopIn(
      inSteps([ran('npm test'), ran('npm test'), ran('npm test')]),
    );
    const digested = (
      loops: readonly ToolLoop[],
      change: Partial<{
        state: 'digested' | 'unreadable';
        dropped: number;
      }> = {},
    ): RunDigest =>
      RunDigest.of({
        ...attemptTrail(null),
        state: change.state ?? 'digested',
        shape: DIGEST_SHAPE,
        failures: [],
        droppedKinds: 0,
        setup: null,
        earlyReads:
          (change.state ?? 'digested') === 'digested'
            ? {
                reads: [],
                droppedReads: 0,
                changed: true,
                calls: 0,
                cost: null,
              }
            : null,
        loops,
        droppedLoopKinds: change.dropped ?? 0,
        wastedLookups:
          (change.state ?? 'digested') === 'digested'
            ? { pairs: [], droppedPairs: 0 }
            : null,
        digestedAt: NOW,
      });

    expect(digested([loop]).loops).toEqual([loop]);
    expect(() => digested([loop], { state: 'unreadable' })).toThrow(
      InvalidRunDigestError,
    );
    expect(() => digested([loop], { dropped: 1 })).toThrow(
      InvalidRunDigestError,
    );
    expect(() => digested([loop, loop])).toThrow(InvalidRunDigestError);
    expect(() => digested([loop], { dropped: -1 })).toThrow(
      InvalidRunDigestError,
    );
    expect(() =>
      digested(
        Array.from({ length: DIGEST_LIMITS.loops + 1 }, (_, index) => ({
          ...loop,
          inputKey: `npm test ${index}`,
        })),
      ),
    ).toThrow(InvalidRunDigestError);
    for (const broken of [
      { longest: LOOP_LENGTH - 1, calls: LOOP_LENGTH - 1 },
      { occurrences: 0 },
      { occurrences: 2, calls: LOOP_LENGTH + 1 },
      { calls: LOOP_LENGTH + 1 },
      { at: new Date(Number.NaN) },
      { command: 'c'.repeat(DIGEST_LIMITS.command + 1) },
      { cost: { amount: -1, currency: 'USD' } },
      { inputKey: 'k'.repeat(DIGEST_LIMITS.inputKey + 1) },
      { input: 'i'.repeat(DIGEST_LIMITS.input + 1) },
      { tool: ' ' },
    ]) {
      expect(() => digested([{ ...loop, ...broken }])).toThrow(
        InvalidRunDigestError,
      );
    }
  });

  it('finds every run of 3 or more equal calls in a row in any sequence of calls', () => {
    const drawnCall = fc.record({
      tool: fc.constantFrom('Bash', 'Read'),
      command: fc.constantFrom('npm test', 'npm test ', 'git diff'),
      failed: fc.boolean(),
    });

    fc.assert(
      fc.property(fc.array(drawnCall, { maxLength: 60 }), (drawn) => {
        const keys = drawn.map((each) => `${each.tool} ${each.command.trim()}`);
        const lengths: number[] = [];
        let length = 0;

        for (const [index, key] of keys.entries()) {
          length = index > 0 && keys[index - 1] === key ? length + 1 : 1;
          if (keys[index + 1] !== key && length >= LOOP_LENGTH) {
            lengths.push(length);
          }
        }

        const loops = loopsIn(
          inSteps(
            drawn.map((each) =>
              ran(each.command, { tool: each.tool, failed: each.failed }),
            ),
          ),
        );

        expect(loops.reduce((sum, each) => sum + each.occurrences, 0)).toBe(
          lengths.length,
        );
        expect(loops.reduce((sum, each) => sum + each.calls, 0)).toBe(
          lengths.reduce((sum, each) => sum + each, 0),
        );
        expect(Math.max(0, ...loops.map((each) => each.longest))).toBe(
          Math.max(0, ...lengths),
        );
      }),
    );
  });

  it('restores any digest of drawn repeated calls as it was', () => {
    const drawnCall = fc.record({
      tool: fc.constantFrom('Bash', 'Read', ''),
      server: fc.option(fc.constantFrom('github', 'linear')),
      kind: fc.option(fc.constantFrom('execute', 'read', 'fetch')),
      input: fc.option(
        fc.oneof(
          fc.constantFrom('npm test', 'git status', 'cat a.ts'),
          fc
            .constantFrom('npm test', 'gh run view 1', 'cat /tmp/x1')
            .map((command) => JSON.stringify({ command })),
          fc.string({ maxLength: 400 }),
        ),
      ),
      subagentId: fc.constantFrom(null, 'child_1'),
      inputCut: fc.boolean(),
      step: fc.integer({ min: -2, max: 30 }),
      startedAt: fc.date(),
      failed: fc.boolean(),
      repeat: fc.integer({ min: 1, max: 6 }),
    });
    const drawnSpend = fc.record({
      at: fc.date(),
      session: fc.constantFrom('root', 'child_1'),
      subagentId: fc.constantFrom(null, 'child_1'),
      cost: fc.option(
        fc.record({
          amount: fc.oneof(fc.double(), fc.double({ min: 0, max: 5 })),
          currency: fc.constantFrom('USD', 'EUR'),
        }),
      ),
    });

    fc.assert(
      fc.property(
        fc.array(drawnCall, { maxLength: 30 }),
        fc.array(drawnSpend, { maxLength: 8 }),
        (drawn, spending) => {
          const calls = drawn.flatMap(({ repeat, ...each }) =>
            Array.from({ length: repeat }, () =>
              call({ ...each, title: '', output: null }),
            ),
          );
          const digest = digestOf(attempt({ calls, spending }));

          expect(RunDigest.restored(digest)).toEqual(digest);
          expect(digest.loops.length).toBeLessThanOrEqual(DIGEST_LIMITS.loops);
        },
      ),
    );
  });
});

describe('the setup time of a run attempt', () => {
  const timedAttempt = (timing: TrailAttempt['timing']): RunDigest =>
    digestOf(attempt({ timing }));

  it('times setup from the first runner entry to the ready working copy, and the wall time to the end of the agent', () => {
    const digest = timedAttempt({
      startedAt: at(0),
      readyAt: at(90),
      agentEndedAt: at(300),
      setupSteps: [
        { name: 'restore', ms: 20_000 },
        { name: 'prepare', ms: 6_000 },
        { name: 'setup', ms: 40_000 },
        { name: 'setup', ms: 60_000 },
      ],
    });

    expect(digest.setup).toEqual({
      setupMs: 90_000,
      wallMs: 300_000,
      steps: [
        { name: 'setup', ms: 60_000 },
        { name: 'restore', ms: 20_000 },
        { name: 'prepare', ms: 6_000 },
      ],
    });
  });

  it('has no setup time when the working copy never got ready, the agent never worked, or the times do not add up', () => {
    const times = { startedAt: at(0), agentEndedAt: at(300), setupSteps: [] };

    expect(timedAttempt(null).setup).toBeNull();
    expect(timedAttempt({ ...times, readyAt: null }).setup).toBeNull();
    expect(timedAttempt({ ...times, readyAt: at(-5) }).setup).toBeNull();
    expect(
      timedAttempt({ ...times, readyAt: at(30), agentEndedAt: null }).setup,
    ).toBeNull();
    expect(
      timedAttempt({ ...times, agentEndedAt: at(0), readyAt: at(0) }).setup,
    ).toBeNull();
    expect(digestOf({ ...attempt(), timing: null }).setup).toBeNull();
  });

  it(`keeps the ${DIGEST_LIMITS.setupSteps} longest named setup steps, cut to ${DIGEST_LIMITS.setupStep} characters`, () => {
    const digest = timedAttempt({
      startedAt: at(0),
      readyAt: at(60),
      agentEndedAt: at(120),
      setupSteps: [
        ...Array.from({ length: 14 }, (_, index) => ({
          name: `step ${index}`,
          ms: (index + 1) * 1000,
        })),
        { name: '  ', ms: 50_000 },
        { name: 'x'.repeat(100), ms: 0 },
      ],
    });

    expect(digest.setup?.steps.map((each) => each.name)).toEqual(
      Array.from({ length: 10 }, (_, index) => `step ${13 - index}`),
    );
  });

  it('keeps no setup time in a digest that could not read the attempt, nor one past its wall time', () => {
    const setup = { setupMs: 10, wallMs: 20, steps: [] };

    expect(() =>
      RunDigest.of({
        ...attemptTrail(null),
        state: 'unreadable',
        shape: DIGEST_SHAPE,
        failures: [],
        droppedKinds: 0,
        setup,
        earlyReads: null,
        loops: [],
        droppedLoopKinds: 0,
        wastedLookups: null,
        digestedAt: NOW,
      }),
    ).toThrow(InvalidRunDigestError);
    expect(() =>
      RunDigest.of({
        ...attemptTrail(null),
        state: 'digested',
        shape: DIGEST_SHAPE,
        failures: [],
        droppedKinds: 0,
        setup: { ...setup, setupMs: 30 },
        earlyReads: {
          reads: [],
          droppedReads: 0,
          changed: true,
          calls: 0,
          cost: null,
        },
        loops: [],
        droppedLoopKinds: 0,
        wastedLookups: { pairs: [], droppedPairs: 0 },
        digestedAt: NOW,
      }),
    ).toThrow(InvalidRunDigestError);
  });
});
