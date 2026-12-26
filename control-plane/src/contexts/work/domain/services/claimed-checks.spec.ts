import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import {
  claimedChecksIn,
  type KnownPullRequest,
  misstatedPullRequests,
  unopenedClaim,
  type RanStep,
  unbackedClaims,
  unbackedNotice,
} from '@work/domain/services/claimed-checks';
import { describe, expect, it } from 'vitest';

let next = 0;

const ran = (
  command: string,
  output: string | null = null,
  status = 'completed',
): RanStep => ({
  index: (next += 1),
  kind: 'tool',
  tool: 'execute',
  status,
  text: command,
  input: JSON.stringify({ command }),
  output,
  changed: false,
});

const edited = (status = 'completed'): RanStep => ({
  index: (next += 1),
  kind: 'tool',
  tool: 'edit',
  status,
  text: 'Edit api/src/routes/services.ts',
  input: null,
  output: null,
  changed: status === 'completed',
});

const PASSES = '`npm run typecheck` and `npm test` pass.';

// The last 8 lines `npm test` showed run 698784b1: the summary of its last workspace only.
const CUT_NPM_TEST = [
  ' RUN  v5.1.2 /workspace/qa-tidepool/cli',
  '',
  '',
  ' Test Files  24 passed (24)',
  '      Tests  462 passed (462)',
  '   Start at  04:20:45',
  '   Duration  1.40s',
  '',
].join('\n');

describe('claimedChecksIn', () => {
  it('reads the checks a note says pass', () => {
    expect(claimedChecksIn(`**Tested:** new tests. ${PASSES}`)).toEqual([
      'tests',
      'typecheck',
    ]);
    expect(
      claimedChecksIn(
        'Typecheck and the full test run pass (462 tests); the repo has no linter.',
      ),
    ).toEqual(['tests', 'typecheck']);
  });

  it('claims nothing where the note speaks of failing or skipping, or of no check', () => {
    expect(
      claimedChecksIn(
        'Tests pass except `route-order`, which fails on main. Added tests for the sort.',
      ),
    ).toEqual([]);
    expect(claimedChecksIn("The typecheck doesn't pass yet.")).toEqual([]);
    expect(claimedChecksIn('Changed the sort order.')).toEqual([]);
  });

  it('claims nothing from words that only look like a pass, or from checks run elsewhere', () => {
    expect(
      claimedChecksIn(
        'Ready for spec; the diff is clean. Refactored the types, build green. Added a pass-through for tests.',
      ),
    ).toEqual([]);
    expect(claimedChecksIn('Tests pass in CI.')).toEqual([]);
  });

  it('claims nothing where the note hopes for a pass or asks for one', () => {
    for (const note of [
      'Merge it once the tests pass.',
      'The tests should pass now.',
      'Make sure the typecheck passes.',
      'Do the tests pass?',
      '**Do the tests pass?**',
      'Merge it once lint and the tests pass.',
      'The typecheck and the tests should pass.',
      'Make sure the typecheck passes and the tests pass.',
    ]) {
      expect(claimedChecksIn(note), note).toEqual([]);
    }
    expect(claimedChecksIn('Tests pass if `CI_URL` is unset.')).toEqual([
      'tests',
    ]);
  });

  it('reads a claim beside a hope for something else', () => {
    for (const note of [
      'It returns 404 if the user is missing, and all tests pass.',
      'It returns 404 if the user is missing and all tests pass.',
      'Fixed the bug where a retry would crash, and the tests pass.',
      'Once I fixed the import, all tests passed.',
      'I ran them to make sure: all tests pass.',
      'I will hand over now: tests pass.',
      'All tests pass, and the typecheck and lint should pass too.',
      'The tests pass, see https://acme.dev/runs?id=7 for the log.',
      'All tests pass, should I merge?',
    ]) {
      expect(claimedChecksIn(note), note).toEqual(['tests']);
    }
  });
});

describe('unbackedClaims', () => {
  it('finds a pass the run’s commands back', () => {
    expect(
      unbackedClaims(PASSES, [
        edited(),
        ran('cd api && npm run typecheck && npm test', 'Tests  462 passed'),
      ]),
    ).toEqual([]);
  });

  it('reads an output of many blank lines quickly', () => {
    const output = `${'\n'.repeat(65_000)}x`;

    expect(
      cpuMsOf(() =>
        unbackedClaims('Tests pass.', [
          ran('npx vitest run | tail -5', output),
        ]),
      ),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it('says where the run ran no such command', () => {
    expect(unbackedClaims('Tests pass.', [edited()])).toEqual([
      { claim: 'tests', why: 'not-run' },
    ]);
  });

  it('does not take a command quoted in the hand-over itself', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('spotlight handover --next review --note "`npm test` passes."'),
      ]),
    ).toEqual([{ claim: 'tests', why: 'not-run' }]);
  });

  it('says where files changed after the last run', () => {
    expect(
      unbackedClaims('Tests pass.', [ran('npx vitest run'), edited()]),
    ).toEqual([
      { claim: 'tests', why: 'changed-after', command: 'npx vitest run' },
    ]);
  });

  it('says where the last run failed, by its output or its status', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test', ' Tests  2 failed | 460 passed (462)'),
      ]),
    ).toEqual([{ claim: 'tests', why: 'failed', command: 'npm test' }]);
    expect(
      unbackedClaims('The typecheck passes.', [
        ran('npx tsc --noEmit', null, 'failed'),
      ]),
    ).toEqual([
      { claim: 'typecheck', why: 'step-failed', command: 'npx tsc --noEmit' },
    ]);
  });

  it('takes an edit that failed for no change', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test', 'Tests  3 passed (3)'),
        edited('failed'),
      ]),
    ).toEqual([]);
  });

  it('says where Spotlight did not see the last run end', () => {
    const lost = (command: string, output: string | null = null) =>
      unbackedClaims('Tests pass.', [ran(command, output, 'in_progress')]);

    // A package script may run more suites after the one whose summary it shows.
    for (const command of ['npm test', 'npm test | tail -8']) {
      expect(lost(command, '  Tests  3 passed (3)')).toEqual([
        {
          claim: 'tests',
          why: 'end-unseen',
          command: 'npm test',
          failedBefore: null,
        },
      ]);
    }
    expect(
      unbackedClaims('The typecheck passes.', [
        ran('npx tsc --noEmit', null, 'pending'),
      ]),
    ).toEqual([
      {
        claim: 'typecheck',
        why: 'end-unseen',
        command: 'npx tsc --noEmit',
        failedBefore: null,
      },
    ]);
  });

  it('goes by the run before one it did not see end, while the files are the same', () => {
    const lost = () => ran('npm test', null, 'in_progress');
    const gaps = (...steps: readonly RanStep[]) =>
      unbackedClaims('Tests pass.', steps);
    const unseen = {
      claim: 'tests',
      why: 'end-unseen',
      command: 'npm test',
      failedBefore: null,
    };

    expect(gaps(ran('npm test'), lost())).toEqual([]);
    expect(gaps(ran('npm test'), lost(), lost())).toEqual([]);
    expect(gaps(ran('npm test'), edited('failed'), lost())).toEqual([]);
    expect(gaps(ran('npm test'), edited(), lost())).toEqual([unseen]);
    expect(gaps(ran('npm test | tail -8'), lost())).toEqual([unseen]);
    expect(gaps(ran('go test ./...', null, 'failed'), lost())).toEqual([
      { ...unseen, failedBefore: 'go test ./...' },
    ]);
    expect(gaps(ran('npm test'), lost(), edited())).toEqual([
      { claim: 'tests', why: 'changed-after', command: 'npm test' },
    ]);
  });

  it('takes no missing end from a step that tells no status', () => {
    expect(
      unbackedClaims('Tests pass.', [{ ...ran('npm test'), status: null }]),
    ).toEqual([]);
  });

  it('sees that a typecheck passed by the line it ends with', () => {
    const why = (command: string, output: string) =>
      unbackedClaims('The typecheck passes.', [
        ran(command, output, 'in_progress'),
      ]).map((each) => each.why);

    for (const [command, output] of [
      ['npx tsc --watch', '[09:12:26] Found 0 errors. Watching for changes.'],
      ['npx tsc -w', '9:12:26 AM - Found 0 errors. Watching for changes.'],
      ['mypy src', 'Success: no issues found in 3 source files'],
      ['npx pyright', '0 errors, 0 warnings, 0 informations'],
    ]) {
      expect(why(command, output), output).toEqual([]);
    }
    expect(why('npx pyright', '10 errors, 0 warnings')).toEqual(['failed']);
    expect(why('npx pyright', '10 errors, and more')).toEqual(['end-unseen']);
    // Each line speaks only for its own kind of check.
    expect(why('npx tsc --noEmit', '  Tests  3 passed (3)')).toEqual([
      'end-unseen',
    ]);
  });

  it('says nothing of a command it did not see end where more came after the check, or it showed its summary', () => {
    for (const [command, output] of [
      ['npm test && spotlight handover', null],
      ['npx vitest run', '      Tests  3 passed (3)'],
    ] as const) {
      expect(
        unbackedClaims('Tests pass.', [ran(command, output, 'in_progress')]),
        command,
      ).toEqual([]);
    }
  });

  it('says a failure that a command showed, though its end was not seen', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test', 'npm error Lifecycle script failed', 'in_progress'),
      ]),
    ).toEqual([{ claim: 'tests', why: 'failed', command: 'npm test' }]);
  });

  it('reads the command where the title quotes it, describes it, or has more of it', () => {
    const titled = (text: string, command: string) =>
      unbackedClaims('Tests pass.', [{ ...ran(command), text }]);

    expect(titled('`npm test`', 'npm test')).toEqual([]);
    expect(titled('Run every test of the api', 'npm test')).toEqual([]);
    expect(titled('cd api && npm test', 'cd api')).toEqual([]);
    expect(titled('cd api && npm test', 'cd api && npm…')).toEqual([]);
    expect(titled('`cd api && npm test`', 'cd api && npm...')).toEqual([]);
    expect(titled('Run every test of the api', 'go test ./...')).toEqual([]);
    expect(
      unbackedClaims('Tests pass.', [
        {
          ...ran('cd api && npm…', null, 'failed'),
          text: 'cd api && npm test',
        },
      ]),
    ).toEqual([{ claim: 'tests', why: 'step-failed', command: 'npm test' }]);
    expect(
      unbackedClaims('Tests pass.', [
        { ...ran('npm test'), text: '`npm test`', input: null },
      ]),
    ).toEqual([]);
  });

  it('sees a pass in an output in colour', () => {
    const escape = String.fromCharCode(27);

    expect(
      unbackedClaims('Tests pass.', [
        ran(
          'npx vitest run | tail -5',
          `${escape}[2m      Tests ${escape}[22m ${escape}[32m3 passed${escape}[39m (3)`,
        ),
      ]),
    ).toEqual([]);
  });

  it('sees a failure in an output in colour, whatever its pipe hides', () => {
    const escape = String.fromCharCode(27);
    const red = (text: string) => `${escape}[31m${text}${escape}[39m`;

    for (const [command, output] of [
      ['npx mocha', `  5 passing (9ms)\n${red('  1 failing')}`],
      [
        'npx jest',
        `${red('Test Suites: ')}${red('1 failed')}, 1 total\nTests:       3 passed, 3 total`,
      ],
      [
        'npx vitest run',
        `      Tests  3 passed (3)\n${red('     Errors ')} ${red('1 error')}`,
      ],
      [
        'pytest',
        `${red('=== ')}3 passed, ${red('1 error')} in 0.1s ${red('===')}`,
      ],
    ]) {
      expect(
        unbackedClaims('Tests pass.', [ran(`${command} | tail -5`, output)]),
      ).toEqual([{ claim: 'tests', why: 'failed', command }]);
    }
  });

  it('blames a failed step only on the command whose status it is', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test && npm run lint', null, 'failed'),
      ]),
    ).toEqual([]);
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm run lint && npm test | tail -3', null, 'failed'),
      ]),
    ).toEqual([{ claim: 'tests', why: 'step-failed', command: 'npm test' }]);
  });

  it('recognises tests run through package runners, wrappers and an inline shell', () => {
    for (const command of [
      'yarn jest',
      'pnpm vitest run',
      'pnpm --filter api test',
      'uv run pytest -q',
      'python3 -m pytest -q',
      'timeout -k 5 --signal=INT 300 npm test',
      'nice -n 10 npm test',
      'env -u CI npm test',
      'npx --yes -p vitest vitest run',
      'timeout 300 env CI=1 npx vitest run',
      'bash -lc "cd api && npm test"',
      'cargo nextest run',
      'dotnet test',
    ]) {
      expect(unbackedClaims('Tests pass.', [ran(command)])).toEqual([]);
    }
    expect(
      unbackedClaims('The typecheck passes.', [ran('python -m mypy src')]),
    ).toEqual([]);
    // It only says where the program is.
    expect(unbackedClaims('Tests pass.', [ran('command -v vitest')])).toEqual([
      { claim: 'tests', why: 'not-run' },
    ]);
    expect(
      unbackedClaims('Tests pass.', [ran('bash -c "npm test | tail -3"')]),
    ).toEqual([
      expect.objectContaining({ why: 'unseen', command: 'npm test' }),
    ]);
  });

  it('takes only the last run, so a later pass backs the claim', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('pytest -q', 'FAILED tests/test_a.py::test_x', 'failed'),
        edited(),
        ran('pytest -q', '3 passed'),
      ]),
    ).toEqual([]);
  });

  it('says where a pipe or `|| true` hid whether the last run failed', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test 2>&1 | tail -8', CUT_NPM_TEST),
      ]),
    ).toEqual([
      {
        claim: 'tests',
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'pipe', command: 'tail' },
      },
    ]);
    expect(
      unbackedClaims('Tests pass.', [ran('go test ./... || true')]),
    ).toEqual([
      {
        claim: 'tests',
        why: 'unseen',
        command: 'go test ./...',
        hiddenBy: { by: 'or', command: '|| true' },
      },
    ]);
  });

  it('takes the summary a hidden status left in sight as the result (R8-23b)', () => {
    const backed = (command: string, output: string, note = 'Tests pass.') =>
      unbackedClaims(note, [ran(command, output)]);

    expect(
      backed(
        'npx vitest run 2>&1 | tail -15',
        ' Test Files  24 passed (24)\n      Tests  473 passed (473)',
      ),
    ).toEqual([]);
    expect(
      backed(
        'npm test 2>&1 | grep -E "FAIL|Tests |Error"',
        '      Tests  1644 passed (1644)\n      Tests  342 passed (342)',
      ),
    ).toEqual([]);
    expect(
      backed(
        'go test -race ./... 2>&1 | grep -E "^(ok|FAIL|---)"',
        'ok  \tprobe/internal/check\t1.2s\nok  \tprobe/internal/runner\t2.0s',
      ),
    ).toEqual([]);
    expect(backed('pytest -q || true', '==== 12 passed in 0.31s ====')).toEqual(
      [],
    );
    expect(
      backed('npx tsc --noEmit | tail -20', '', 'The typecheck passes.'),
    ).toEqual([]);
  });

  it('reads the status a run printed with PIPESTATUS (R8-23b)', () => {
    const status = (index: string) => ['$', `{PIPESTATUS[${index}]}`].join('');
    const command = `npm test 2>&1 | tail -8; echo rc=${status('0')}; npm run typecheck 2>&1 | tail -4; echo "tc ${status('@')}"`;

    expect(
      unbackedClaims(PASSES, [
        ran(command, 'Tests  466 passed\nrc=0\n> tsc --noEmit\ntc 0 0'),
      ]),
    ).toEqual([]);
    expect(
      unbackedClaims(PASSES, [ran(command, 'Tests  466 passed\nrc=1\ntc 2 0')]),
    ).toEqual([
      { claim: 'tests', why: 'failed', command: 'npm test' },
      { claim: 'typecheck', why: 'failed', command: 'npm run typecheck' },
    ]);
  });

  it('accepts no output a pipe cut or counted, and no failure it can name (R8-23b)', () => {
    const why = (command: string, output: string, note = 'Tests pass.') =>
      unbackedClaims(note, [ran(command, output)]).map((each) => each.why);
    const status = (index: string) => ['$', `{PIPESTATUS[${index}]}`].join('');

    expect(why('npx jest | head -30', 'PASS src/a.test.ts')).toEqual([
      'unseen',
    ]);
    expect(why('npx tsc --noEmit | wc -l', '0', 'Typecheck passes.')).toEqual([
      'unseen',
    ]);
    expect(why('npm test 2>&1 | tail -c 300', 'Tests  5 passed')).toEqual([
      'unseen',
    ]);
    expect(
      why('npm test 2>&1 | grep -iE "fail|pass" | tail -1', 'Tests  5 passed'),
    ).toEqual(['unseen']);
    expect(why('npm test | grep -c failed', '0')).toEqual(['unseen']);
    expect(
      why(
        'npx tsc --noEmit | tail -3',
        "src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.",
        'Typecheck passes.',
      ),
    ).toEqual(['failed']);
    expect(
      why(
        'npm run typecheck 2>&1 | grep -E "FAIL|Tests|Error" || true',
        '',
        'Typecheck passes.',
      ),
    ).toEqual(['unseen']);
    expect(why('npx mocha | tail', '  4 passing\n  1 failing')).toEqual([
      'failed',
    ]);
    expect(
      why(
        'cargo test || true',
        'test result: ok. 3 passed\ntest result: FAILED. 1 passed; 1 failed',
      ),
    ).toEqual(['failed']);
    expect(
      why(
        `npx vitest run a | tail -3; echo rc=${status('0')}; npx vitest run b | tail -3; echo rc=${status('0')}`,
        'Tests  2 passed\nrc=0\nTests  3 passed\nrc=0',
      ),
    ).toEqual([]);
    expect(
      why(
        `(npm test | tail -3); echo rc=${status('0')}`,
        'Tests  2 passed\nrc=0',
      ),
    ).toEqual(['unseen']);
  });

  it('takes an output a `tail` did not fill as all of it (R8-23b)', () => {
    const goOk = [
      'ok  \tgithub.com/acme/probe\t1.7s',
      'ok  \tgithub.com/acme/probe/internal/check\t(cached)',
      'ok  \tgithub.com/acme/probe/internal/runner\t1.0s',
    ].join('\n');

    expect(
      unbackedClaims('`go test -race ./...` passes.', [
        ran('go vet ./... && go test -race ./... 2>&1 | tail', goOk),
      ]),
    ).toEqual([]);
    expect(
      unbackedClaims('`go test -race ./...` passes.', [
        ran('go test -race ./... 2>&1 | tail -n 3', goOk),
      ]).map((each) => each.why),
    ).toEqual(['unseen']);
  });

  it('still says where the output in sight cannot show the result (R8-23b)', () => {
    const unseen = (command: string, output: string, note = 'Tests pass.') =>
      unbackedClaims(note, [ran(command, output)]).map((each) => each.why);

    // A package script may run several suites; the cut shows only the last one's summary.
    expect(unseen('npm test 2>&1 | tail -8', CUT_NPM_TEST)).toEqual(['unseen']);
    expect(
      unseen('go test ./... | tail -3', 'ok  \tprobe/internal/runner\t2.0s'),
    ).toEqual(['unseen']);
    expect(unseen('npm test 2>&1 | grep -c passed', '3')).toEqual(['unseen']);
    expect(
      unseen(
        'npm run typecheck 2>&1 | tail -3',
        '> tsc --noEmit',
        'Typecheck passes.',
      ),
    ).toEqual(['unseen']);
    expect(
      unseen(
        'npm test 2>&1 | grep -E "Tests|FAIL"',
        'npm error Lifecycle script `test` failed\n      Tests  466 passed (466)',
      ),
    ).toEqual(['failed']);
    expect(
      unseen(
        'npx tsc --noEmit | tail -1',
        'Found 2 errors in 1 file.',
        'Typecheck passes.',
      ),
    ).toEqual(['failed']);
  });

  it('takes a pattern it cannot read as one that may leave failures out', () => {
    const why = (pattern: string) =>
      unbackedClaims('Tests pass.', [
        ran(`npx vitest run | grep -E '${pattern}'`, ' Tests  5 passed (5)'),
      ]).map((each) => each.why);
    const nested = `${'('.repeat(3)}.*${')*'.repeat(3)}#`;

    expect(why('FAIL|^ *(Tests|Test Files)')).toEqual([]);
    // Written with a class of its own, it was read as keeping them before.
    expect(why('FAIL|[T]ests')).toEqual(['unseen']);
    expect(cpuMsOf(() => expect(why(nested)).toEqual(['unseen']))).toBeLessThan(
      LINEAR_WITHIN_MS,
    );
  });

  it('reads no status where nothing tells the printed ones apart', () => {
    const status = (index: string) => ['$', `{PIPESTATUS[${index}]}`].join('');
    const why = (printed: string, output: string) =>
      unbackedClaims('Tests pass.', [
        ran(`npm test | tail -8; echo rc=${printed}`, output),
      ]).map((each) => each.why);

    expect(why(`${status('0')} ${status('1')}`, 'rc=0 0')).toEqual([]);
    expect(why(`${status('0')}${status('1')}`, 'rc=00')).toEqual(['unseen']);
    expect(why(`${status('@')} ${status('@')}`, 'rc=0 0 0 0')).toEqual([
      'unseen',
    ]);
    expect(why(status('0'), 'rc=0000')).toEqual(['unseen']);
    expect(
      cpuMsOf(() => why(status('0').repeat(12), `rc=${'0'.repeat(4_000)}x`)),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it('trusts a pipe into a command that passes the whole output on', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test 2>&1 | tee test.log', 'Tests  462 passed'),
      ]),
    ).toEqual([]);
  });

  it('trusts no pipe that cuts what such a command passed on', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test 2>&1 | tee test.log | tail -8', CUT_NPM_TEST),
      ]),
    ).toEqual([
      {
        claim: 'tests',
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'pipe', command: 'tail' },
      },
    ]);
    expect(
      unbackedClaims('Tests pass.', [
        ran('npx vitest run | tee test.log | tail -8', CUT_NPM_TEST),
      ]),
    ).toEqual([]);
  });

  it('says where `|| true` swallows the status that pipefail kept', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('set -o pipefail; npm test | tail -8 || true', CUT_NPM_TEST),
      ]),
    ).toEqual([
      {
        claim: 'tests',
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'or', command: '|| true' },
      },
    ]);
  });

  it('trusts a pipe under pipefail', () => {
    for (const command of [
      'set -euo pipefail\nnpm test 2>&1 | tail -8',
      'bash -o pipefail -c "npm test | tail -8"',
      'bash -eo pipefail -c "npm test | tail -8"',
      'bash -euo pipefail -c "npm test | tee t.log | tail -8"',
    ]) {
      expect(
        unbackedClaims('Tests pass.', [ran(command, CUT_NPM_TEST)]),
        command,
      ).toEqual([]);
    }
  });

  it('takes pipefail only for the shell that has it', () => {
    for (const command of [
      'bash +o pipefail -c "npm test | tail -8"',
      'bash -o pipefail -c "npm test" | tail -8',
      'bash -o pipefail -c "npm run lint"; npm test | tail -8',
      'bash -c "set -o pipefail; npm run lint"; npm test | tail -8',
      'set -o pipefail; bash -c "npm test | tail -8"',
    ]) {
      expect(
        unbackedClaims('Tests pass.', [ran(command, CUT_NPM_TEST)]),
        command,
      ).toEqual([
        {
          claim: 'tests',
          why: 'unseen',
          command: 'npm test',
          hiddenBy: { by: 'pipe', command: 'tail' },
        },
      ]);
    }
  });

  it('names what hid the status first', () => {
    const hiddenBy = (command: string) =>
      unbackedClaims('Tests pass.', [ran(command)]).map((each) =>
        each.why === 'unseen' ? each.hiddenBy.command : each.why,
      );

    expect(hiddenBy('npm test | tail -8 | head -3')).toEqual(['tail']);
    expect(hiddenBy('npm test || :')).toEqual(['|| :']);
    expect(hiddenBy('bash -c "npm test" || true')).toEqual(['|| true']);
    expect(hiddenBy('npm test; true')).toEqual([]);
    expect(hiddenBy('npm test || exit 1')).toEqual([]);
  });

  it.each([
    ['checks', 'npm test | tail -8; '.repeat(20_000)],
    ['pipes', `npm test ${'| tail -8 '.repeat(20_000)}`],
    ['shells', 'bash -c "npm test | tail -8"; '.repeat(10_000)],
  ])('reads a long command of %s quickly', (_, command) => {
    expect(
      cpuMsOf(() => unbackedClaims('Tests pass.', [ran(command)])),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});

describe('unbackedNotice', () => {
  it('lists each claim the run’s commands do not back', () => {
    expect(
      unbackedNotice([
        {
          claim: 'tests',
          why: 'unseen',
          command: 'npm test',
          hiddenBy: { by: 'pipe', command: 'tail' },
        },
        { claim: 'typecheck', why: 'changed-after', command: 'tsc' },
        { claim: 'tests', why: 'not-run' },
        {
          claim: 'tests',
          why: 'end-unseen',
          command: 'npm test',
          failedBefore: null,
        },
        {
          claim: 'tests',
          why: 'end-unseen',
          command: 'npm test',
          failedBefore: 'npx vitest run',
        },
      ]),
    ).toBe(
      [
        '**Spotlight could not confirm this note’s checks from the run’s commands.**',
        '- It says the tests pass, but the run piped its last test command, `npm test`, into `tail`, which hides whether it failed.',
        '- It says the typecheck passes, but the run changed files after its last typecheck command, `tsc`.',
        '- It says the tests pass, but the run ran no test command Spotlight recognises.',
        '- It says the tests pass, but Spotlight did not see its last test command, `npm test`, end.',
        '- It says the tests pass, but Spotlight did not see its last test command, `npm test`, end, and an earlier one, `npx vitest run`, did not pass.',
        'Run them again before relying on the note.',
      ].join('\n'),
    );
  });

  it('says nothing where every claim is backed', () => {
    expect(unbackedNotice([])).toBeNull();
  });
});

const pullRequest = (number: number, state: 'open' | 'merged' | 'closed') => ({
  url: PullRequestUrl.of(
    `https://github.com/usespotlightai/qa-tidepool/pull/${number}`,
  ),
  open: state === 'open',
  merged: state === 'merged',
});

describe('misstatedPullRequests (R11-P3-9)', () => {
  // Run 067ee5dc's first line, while #699 was open with changes requested.
  const RUN_067EE5DC = [
    'Task complete: 4xx exit code test added and merged.',
    '',
    '## Tests',
    'All probe package tests pass (5 packages):',
  ].join('\n');

  it('flags a merge the task’s pull request did not have', () => {
    expect(
      misstatedPullRequests(RUN_067EE5DC, [pullRequest(699, 'open')]),
    ).toEqual([
      {
        claim: 'merged',
        why: 'pull-request-state',
        pullRequest: '#699',
        seen: 'open',
      },
    ]);
    expect(
      misstatedPullRequests('PR #699 merged.', [pullRequest(699, 'closed')]),
    ).toEqual([
      {
        claim: 'merged',
        why: 'pull-request-state',
        pullRequest: '#699',
        seen: 'closed',
      },
    ]);
  });

  it.each([
    ['words joined by dashes', `merged ${'a-'.repeat(33_000)}`],
    ['times', `merged pr ${'after '.repeat(40_000)}`],
    ['opening quotes', `merged ${'“'.repeat(100_000)}`],
  ])('reads a long note of %s quickly', (_, note) => {
    const open = [pullRequest(699, 'open')];

    expect(cpuMsOf(() => misstatedPullRequests(note, open))).toBeLessThan(
      LINEAR_WITHIN_MS,
    );
  });

  it.each([
    'PR #699 merged.',
    'PR usespotlightai/qa-tidepool#699 merged.',
    'PR -usespotlightai/qa-tidepool#699 merged.',
    'Merged https://github.com/usespotlightai/qa-tidepool/pull/699',
  ])('finds the pull request in %j', (note) => {
    expect(
      misstatedPullRequests(note, [pullRequest(699, 'open')]),
    ).toMatchObject([{ claim: 'merged', pullRequest: '#699' }]);
  });

  it('reads what a quote with no end on its line holds, and not what one with an end does', () => {
    const open = [pullRequest(699, 'open')];

    expect(misstatedPullRequests('It says “PR #699 merged', open)).toHaveLength(
      1,
    );
    expect(misstatedPullRequests('It says “PR #699 merged”', open)).toEqual([]);
    expect(
      misstatedPullRequests('It says “PR #699 merged” and “more', open),
    ).toEqual([]);
  });

  it('leaves a pull request of another repository to that one', () => {
    expect(
      misstatedPullRequests('PR acme/widgets#699 merged.', [
        pullRequest(699, 'open'),
      ]),
    ).toEqual([]);
  });

  it('takes a number that two pull requests have for either of them', () => {
    const docs = (state: 'open' | 'merged') => ({
      ...pullRequest(699, state),
      url: PullRequestUrl.of('https://github.com/usespotlightai/docs/pull/699'),
    });

    expect(
      misstatedPullRequests('PR #699 merged.', [
        pullRequest(699, 'merged'),
        docs('open'),
      ]),
    ).toEqual([]);
    expect(
      misstatedPullRequests('PR #699 merged.', [
        pullRequest(699, 'open'),
        docs('open'),
      ]),
    ).toMatchObject([
      { pullRequest: 'usespotlightai/qa-tidepool#699' },
      { pullRequest: 'usespotlightai/docs#699' },
    ]);
  });

  it('flags a close of a pull request that is open', () => {
    expect(
      misstatedPullRequests('Closed PR #699 as a duplicate.', [
        pullRequest(699, 'open'),
      ]),
    ).toEqual([
      {
        claim: 'closed',
        why: 'pull-request-state',
        pullRequest: '#699',
        seen: 'open',
      },
    ]);
  });

  it('flags a merge into the base, or one said after review', () => {
    const open = [pullRequest(699, 'open')];

    for (const note of [
      'PR #699 merged into main.',
      'PR #699 was merged after review.',
      'The change was merged in.',
    ]) {
      expect(misstatedPullRequests(note, open)).toEqual([
        {
          claim: 'merged',
          why: 'pull-request-state',
          pullRequest: '#699',
          seen: 'open',
        },
      ]);
    }
  });

  it('takes a claim Spotlight saw hold, or cannot check', () => {
    expect(
      misstatedPullRequests(RUN_067EE5DC, [pullRequest(699, 'merged')]),
    ).toEqual([]);
    expect(misstatedPullRequests(RUN_067EE5DC, [])).toEqual([]);
    expect(
      misstatedPullRequests('Closed #699.', [pullRequest(699, 'closed')]),
    ).toEqual([]);
    expect(
      misstatedPullRequests('Rebased after #650 merged; #650 is merged.', [
        pullRequest(699, 'open'),
      ]),
    ).toEqual([]);
  });

  it('reads no claim in a merge to come, a merged base or a closed issue', () => {
    const open = [pullRequest(699, 'open')];

    for (const note of [
      'PR #699 ready for merge.',
      'Merged main into the branch and resolved the CHANGELOG conflict.',
      'Merged origin/main to pick up the new fixture.',
      'It will be merged once CI passes.',
      'Not merged yet: it waits on review.',
      'Branch merges cleanly with main.',
      'This closed issue #12.',
      'Closed the file handle in the reporter.',
      'Merged in the latest main.',
      'Merged the dependency bump into the lockfile.',
    ]) {
      expect(misstatedPullRequests(note, open)).toEqual([]);
    }
  });

  it('reads no claim in code, a quotation, a time or a case, or of another repository’s or another pull request', () => {
    const open = [pullRequest(699, 'open')];

    for (const note of [
      'Added a `merged` flag to the PR model.',
      'The bot posts "PR merged" twice.',
      'Rebased after the dependency PR merged.',
      'Handled the case where the PR is merged or closed.',
      'Bumped to acme/lib#699, which is merged.',
      'Upstream https://github.com/acme/lib/pull/699 merged.',
      'This PR (#699) builds on #650, which was merged.',
    ]) {
      expect(misstatedPullRequests(note, open)).toEqual([]);
    }
    expect(
      misstatedPullRequests('usespotlightai/qa-tidepool#699 merged.', open),
    ).toHaveLength(1);
  });
});

describe('unbackedNotice for a pull request’s state (R11-P3-9)', () => {
  it('says in one sentence what Spotlight sees, before the checks', () => {
    expect(
      unbackedNotice([
        { claim: 'tests', why: 'not-run' },
        {
          claim: 'merged',
          why: 'pull-request-state',
          pullRequest: '#699',
          seen: 'open',
        },
      ]),
    ).toBe(
      [
        '**This note says #699 is merged, but Spotlight sees it open.**',
        '',
        '**Spotlight could not confirm this note’s checks from the run’s commands.**',
        '- It says the tests pass, but the run ran no test command Spotlight recognises.',
        'Run them again before relying on the note.',
      ].join('\n'),
    );
  });
});

describe('unopenedClaim (R11-P3-9)', () => {
  it('flags closing as complete at a station that opens pull requests, with none', () => {
    expect(
      unopenedClaim({
        suggestsClosing: true,
        lastWords: null,
        opensPullRequests: true,
        known: [],
      }),
    ).toEqual([{ claim: 'complete', why: 'no-pull-request' }]);
    expect(
      unbackedNotice([{ claim: 'complete', why: 'no-pull-request' }]),
    ).toBe(
      '**This note says the work is complete, but the task has no pull request.**',
    );
  });

  it('takes it where a pull request exists, the station opens none, or the run closes nothing', () => {
    expect(
      unopenedClaim({
        suggestsClosing: true,
        lastWords: null,
        opensPullRequests: true,
        known: [pullRequest(711, 'open')],
      }),
    ).toEqual([]);
    expect(
      unopenedClaim({
        suggestsClosing: true,
        lastWords: null,
        opensPullRequests: false,
        known: [],
      }),
    ).toEqual([]);
    expect(
      unopenedClaim({
        suggestsClosing: false,
        lastWords: null,
        opensPullRequests: true,
        known: [],
      }),
    ).toEqual([]);
  });

  describe('a run that ends without a hand-over (R11-P3-19)', () => {
    const ended = (
      lastWords: string,
      known: readonly KnownPullRequest[] = [],
    ) =>
      unopenedClaim({
        suggestsClosing: false,
        lastWords,
        opensPullRequests: true,
        known,
      });

    it('flags last words that say the work is complete while the task has no pull request', () => {
      expect(
        ended(
          'Handover complete. All changes are sound and ready.\n\n```\nspotlight handover --next done\n```',
        ),
      ).toEqual([{ claim: 'complete', why: 'no-pull-request' }]);
      expect(ended('Done: the fix is in.')).toEqual([
        { claim: 'complete', why: 'no-pull-request' },
      ]);
    });

    it('takes last words that claim nothing, or doubt it, or a task with a pull request', () => {
      expect(ended('I looked at the diff and found two issues.')).toEqual([]);
      expect(ended("It isn't done yet: the tests still fail.")).toEqual([]);
      expect(ended('Should I mark it complete?')).toEqual([]);
      expect(ended('Done.', [pullRequest(721, 'open')])).toEqual([]);
    });

    it('takes no claim from code, quotations or a closing question (R11-P3-19)', () => {
      expect(ended('```\nspotlight handover --next done\n```')).toEqual([]);
      expect(ended('> Task complete.\n\nThat note is wrong.')).toEqual([]);
      expect(ended('The issue says "the work is complete".')).toEqual([]);
      expect(ended('Once this is done, open the pull request.')).toEqual([]);
      expect(
        ended(
          'The implementation is complete. Want me to open a pull request?',
        ),
      ).toEqual([]);
    });
  });
});
