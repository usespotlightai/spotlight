import type {
  BaseChecks,
  FailedCheck,
} from '@github/application/dto/pull-request-activity.dto';
import {
  type FailedChecks,
  failedChecksMessage,
} from '@integrations/infrastructure/webhooks/failed-checks.message';
import { describe, expect, it } from 'vitest';

const check = (over: Partial<FailedCheck> = {}): FailedCheck => ({
  name: 'web',
  step: null,
  summary: null,
  log: null,
  tests: [],
  failures: [],
  tested: 'head',
  cause: 'code',
  ...over,
});

const OUTSIDE_THE_CHANGE =
  'If a failure is outside the change of this task, for example a flaky test, do not change code for it. Say that the failure is outside the change, name the failed test, and ask a person to re-run the checks.';

const message = (
  checks: readonly FailedCheck[],
  over: Partial<Omit<FailedChecks, 'checks'>> = {},
): string | null =>
  failedChecksMessage({
    checks,
    conclusion: 'failure',
    base: 'main',
    baseChecks: null,
    ...over,
  });

const details = (body: string | null): string =>
  (body ?? '').split('\n\n').slice(0, -1).join('\n\n');

const red = (over: Partial<BaseChecks> = {}): BaseChecks => ({
  branch: 'main',
  commit: 'def4567890',
  state: 'failing',
  failed: ['check'],
  ...over,
});

describe('failedChecksMessage', () => {
  it('says nothing when no check is named', () => {
    expect(message([])).toBeNull();
  });

  it('sends the agent to the workflow file when GitHub could not start the workflow, whether it lists a check or not', () => {
    const notStarted =
      'GitHub could not start the workflow. Check whether this change broke its workflow file, and fix it if so. If it did not, say so and ask a person to look at the workflow run on GitHub.';

    expect(message([], { conclusion: 'startup_failure' })).toBe(notStarted);
    expect(
      message([check({ cause: 'infrastructure' })], {
        conclusion: 'startup_failure',
      }),
    ).toBe(
      `Failed: web.\n\nGitHub stopped these checks before any step ran.\n\n${notStarted}`,
    );
  });

  it('still says how to reproduce a failure when a check ran although GitHub could not start the workflow', () => {
    expect(
      message([check({ log: 'FAIL' })], { conclusion: 'startup_failure' }),
    ).toContain(OUTSIDE_THE_CHANGE);
  });

  it('says that the checks ran out of time', () => {
    expect(message([check()], { conclusion: 'timed_out' })).toBe(
      `Failed: web.\n\nThese checks ran out of time.\n\nSpotlight could not read the logs of these checks.\n\n${OUTSIDE_THE_CHANGE}`,
    );
    expect(message([check()])).not.toContain('ran out of time');
  });

  it('names only the checks when it knows nothing more', () => {
    expect(message([check(), check({ name: 'gitleaks' })])).toBe(
      `Failed: web, gitleaks.\n\nSpotlight could not read the logs of these checks.\n\n${OUTSIDE_THE_CHANGE}`,
    );
  });

  it('says GitHub stopped the checks before any step ran, when it did so for every one', () => {
    expect(
      message([
        check({ cause: 'infrastructure' }),
        check({ name: 'gitleaks', cause: 'infrastructure' }),
      ]),
    ).toBe(
      `Failed: web, gitleaks.\n\nGitHub stopped these checks before any step ran.\n\n${OUTSIDE_THE_CHANGE}`,
    );
  });

  it('does not say GitHub stopped the checks when one ran on the code', () => {
    expect(
      message([
        check({ cause: 'infrastructure' }),
        check({ name: 'gitleaks' }),
      ]),
    ).not.toContain('GitHub stopped');
  });

  it('says what a check ran on next to its step', () => {
    expect(message([check({ step: 'Test' })])).toContain(
      '**web** failed at the step "Test". It ran on the head of this branch.',
    );
  });

  it('gives the failed step even without a log', () => {
    expect(
      details(message([check({ step: 'React Doctor', tested: null })])),
    ).toBe('Failed: web.\n\n**web** failed at the step "React Doctor".');
  });

  it('gives the summary of a check that is not an Actions job', () => {
    expect(
      details(
        message([
          check({
            name: 'CodeQL',
            summary: '1 new alert\n\nUse of a weak hash.',
            tested: null,
          }),
        ]),
      ),
    ).toBe(
      'Failed: CodeQL.\n\n**CodeQL** failed.\n\n1 new alert\n\nUse of a weak hash.',
    );
  });

  it('keeps only the last 40 lines of a log', () => {
    const log = Array.from({ length: 100 }, (_, at) => `line ${at}`).join('\n');
    const body = message([check({ log })]) ?? '';

    expect(body).toContain('line 99');
    expect(body).toContain('line 60');
    expect(body).not.toContain('line 59\n');
  });

  it('keeps only the start of a long summary', () => {
    const summary = 'x'.repeat(5_000);
    const body = message([check({ summary })]) ?? '';

    expect(body).toContain('x'.repeat(2_000));
    expect(body).not.toContain('x'.repeat(2_001));
  });

  it('gives details of the first five checks and names the others', () => {
    const checks = Array.from({ length: 7 }, (_, at) =>
      check({ name: `job ${at}`, step: 'Test' }),
    );
    const body = message(checks) ?? '';

    expect(body).toContain(
      'Failed: job 0, job 1, job 2, job 3, job 4, job 5, job 6.',
    );
    expect(body).toContain('**job 4** failed at the step');
    expect(body).not.toContain('**job 5**');
  });

  it('details the first five checks it knows more about, wherever they are in the list', () => {
    const bare = Array.from({ length: 5 }, (_, at) =>
      check({ name: `scan ${at}`, tested: null }),
    );
    const body =
      message([...bare, check({ name: 'web', step: 'Build' })]) ?? '';

    expect(body).toContain('**web** failed at the step "Build".');
  });

  it('fences a log that has fences of its own', () => {
    expect(details(message([check({ log: '```js\nx\n```' })]))).toBe(
      'Failed: web.\n\n**web** failed. It ran on the head of this branch.\n\nThe end of its log:\n\n````text\n```js\nx\n```\n````',
    );
  });

  describe('a check whose log names the failed tests', () => {
    const failing = check({
      name: 'check',
      step: 'Test',
      tested: 'merge',
      log: 'api: 22 passed\n##[error]Process completed with exit code 1.',
      tests: [
        'test/route-order.test.ts > route registration > registers the same routes in the same order',
      ],
      failures: [
        'FAIL test/route-order.test.ts > route registration > registers the same routes in the same order',
        'AssertionError: expected [ …(100) ] to deeply equal [ …(98) ]',
        'Tests 1 failed | 1450 passed (1451)',
      ],
    });

    it('lists the failed tests and why they failed, in place of the end of the log', () => {
      const body = message([failing]) ?? '';

      expect(body).toContain(
        '**check** failed at the step "Test". It ran on this branch merged with `main`, not on the branch alone.',
      );
      expect(body).toContain(
        'Failed tests:\n- test/route-order.test.ts > route registration > registers the same routes in the same order',
      );
      expect(body).toContain(
        'Why:\n\n```text\nFAIL test/route-order.test.ts > route registration > registers the same routes in the same order\nAssertionError: expected [ …(100) ] to deeply equal [ …(98) ]\nTests 1 failed | 1450 passed (1451)\n```',
      );
      expect(body).toContain(
        'The end of its log:\n\n```text\napi: 22 passed\n##[error]Process completed with exit code 1.\n```',
      );
    });

    it('keeps only a short end of the log next to the failed tests', () => {
      const log = Array.from({ length: 30 }, (_, at) => `line ${at}`).join(
        '\n',
      );
      const body = message([{ ...failing, log }]) ?? '';

      expect(body).toContain('line 20\n');
      expect(body).not.toContain('line 19\n');
    });

    it('tells the agent to reproduce the failure on the merge with the base before calling it outside the change', () => {
      const body = message([failing]) ?? '';

      expect(body).toContain(
        'Before you conclude, reproduce it on the merge: `git fetch origin main && git merge --no-edit origin/main` locally, then run the failed tests.',
      );
      expect(body).toContain('a re-run would fail the same way');
      expect(body).not.toContain(OUTSIDE_THE_CHANGE);
    });

    it('says the base is red when its latest checks fail too', () => {
      expect(message([failing], { baseChecks: red() })).toContain(
        'The latest checks on `main` (def4567) fail too: check. `main` itself is red, so this failure may not come from this change.',
      );
    });

    it('says when the base passes, is still running or ran no checks', () => {
      expect(
        message([failing], { baseChecks: red({ state: 'passing' }) }),
      ).toContain('The latest checks on `main` (def4567) pass.');
      expect(
        message([failing], { baseChecks: red({ state: 'pending' }) }),
      ).toContain('The latest checks on `main` (def4567) are still running.');
      expect(
        message([failing], { baseChecks: red({ state: 'none' }) }),
      ).toContain('No checks ran on the latest commit of `main` (def4567).');
      expect(
        message([failing], { baseChecks: red({ state: 'cancelled' }) }),
      ).toContain('The latest checks on `main` (def4567) were cancelled.');
    });

    it('asks for the merge with the base branch, unnamed, when GitHub did not name it', () => {
      const body = message([failing], { base: null }) ?? '';

      expect(body).toContain(
        'It ran on this branch merged with its base branch, not on the branch alone.',
      );
      expect(body).toContain('`git merge` the latest base branch locally');
    });
  });

  it('asks for the merge too when it cannot tell what a check ran on, without saying it ran there', () => {
    const body = message([check({ tested: null, step: 'Test' })]) ?? '';

    expect(body).toContain(
      'GitHub Actions runs the pull_request workflows of a pull request on its merge with `main`; if these checks ran so,',
    );
    expect(body).toContain('reproduce it on the merge');
  });

  it('says a check ran on the merge only for the check that did', () => {
    const body =
      message([
        check({ name: 'api', step: 'Test', tested: 'merge' }),
        check({ name: 'deploy', step: 'Plan', tested: 'head' }),
      ]) ?? '';

    expect(body).toContain(
      '**api** failed at the step "Test". It ran on this branch merged with `main`',
    );
    expect(body).toContain(
      '**deploy** failed at the step "Plan". It ran on the head of this branch.',
    );
    expect(body).toContain(
      'A check that ran on the merge with `main` tested more than this branch',
    );
  });

  it('details no more checks once their details pass the budget, but names them all', () => {
    const big = (name: string) =>
      check({
        name,
        step: 'Test',
        failures: Array.from(
          { length: 30 },
          (_, at) => `${name} ${at} ${'x'.repeat(180)}`,
        ),
      });
    const body = message([big('a'), big('b'), big('c')]) ?? '';

    expect(body).toContain('Failed: a, b, c.');
    expect(body).toContain('**b** failed');
    expect(body).not.toContain('**c** failed');
  });
});
