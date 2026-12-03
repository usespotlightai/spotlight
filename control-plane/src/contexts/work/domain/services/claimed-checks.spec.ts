import {
  claimedChecksIn,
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

const edited = (): RanStep => ({
  index: (next += 1),
  kind: 'tool',
  tool: 'edit',
  status: 'completed',
  text: 'Edit api/src/routes/services.ts',
  input: null,
  output: null,
  changed: true,
});

const PASSES = '`npm run typecheck` and `npm test` pass.';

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
      'timeout 300 env CI=1 npx vitest run',
      'bash -lc "cd api && npm test"',
      'cargo nextest run',
      'dotnet test',
    ]) {
      expect(unbackedClaims('Tests pass.', [ran(command)])).toEqual([]);
    }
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
        ran('npm test 2>&1 | tail -8', 'Tests  462 passed'),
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

  it('trusts a pipe into a command that passes the whole output on', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('npm test 2>&1 | tee test.log', 'Tests  462 passed'),
      ]),
    ).toEqual([]);
  });

  it('trusts a pipe under pipefail', () => {
    expect(
      unbackedClaims('Tests pass.', [
        ran('set -euo pipefail\nnpm test 2>&1 | tail -8', 'Tests  462 passed'),
      ]),
    ).toEqual([]);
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
      ]),
    ).toBe(
      [
        '**Spotlight could not confirm this note’s checks from the run’s commands.**',
        '- It says the tests pass, but the run piped its last test command, `npm test`, into `tail`, which hides whether it failed.',
        '- It says the typecheck passes, but the run changed files after its last typecheck command, `tsc`.',
        '- It says the tests pass, but the run ran no test command Spotlight recognises.',
        'Run them again before relying on the note.',
      ].join('\n'),
    );
  });

  it('says nothing where every claim is backed', () => {
    expect(unbackedNotice([])).toBeNull();
  });
});
