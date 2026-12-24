import type { SuiteFailedCheckDto } from '@github/application/ports/check-runs.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubCheckRuns } from '@github/infrastructure/github/github-check-runs';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/api/pull/7');

const access = partial<RepositoryAccessPort>({
  credential: vi.fn(async () => ({
    username: 'x-access-token',
    password: 'tok_1',
  })),
});

const answering = (status: number, body: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: new Headers(),
  json: async () => body,
});

const RUNS = {
  total_count: 3,
  check_runs: [
    {
      id: 11,
      name: 'web / build',
      conclusion: 'failure',
      html_url: 'https://github.com/acme/api/actions/runs/1/job/11',
      app: { slug: 'github-actions' },
      output: { title: null, summary: null },
    },
    {
      id: 12,
      name: 'web / test',
      conclusion: 'success',
      app: { slug: 'github-actions' },
    },
    {
      id: 13,
      name: 'CodeQL',
      conclusion: 'failure',
      html_url: 'https://github.com/acme/api/runs/13',
      app: { slug: 'github-advanced-security' },
      output: { title: '1 new alert', summary: 'Use of a weak hash.' },
    },
  ],
};

const LOG = [
  '2026-11-02T10:00:00.0000000Z ##[group]Run npm run build',
  '2026-11-02T10:00:01.0000000Z src/app.ts(3,1): error TS2322',
  '2026-11-02T10:00:02.0000000Z ##[error]Process completed with exit code 2.',
].join('\n');

const requested: string[] = [];

const github = (
  over: {
    logs?: number;
    unreachable?: boolean;
    runs?: { total_count: number; check_runs: readonly object[] };
  } = {},
) =>
  vi.stubGlobal('fetch', async (url: string) => {
    requested.push(url);

    if (over.unreachable && url.includes('/actions/jobs/')) {
      throw new TypeError('fetch failed');
    }

    if (url.endsWith('/pulls/7')) {
      return answering(200, { head: { sha: 'abc123' } });
    }
    if (url.includes('/commits/abc123/check-runs')) {
      return answering(200, over.runs ?? RUNS);
    }
    if (url.includes('/check-suites/42/check-runs')) {
      return answering(200, over.runs ?? RUNS);
    }
    if (url.endsWith('/actions/runs/1')) {
      return answering(200, { event: 'pull_request' });
    }
    if (url.endsWith('/branches/release/2026')) {
      return answering(200, { commit: { sha: 'def456' } });
    }
    if (url.includes('/commits/def456/check-runs')) {
      return answering(200, over.runs ?? RUNS);
    }
    if (url.endsWith('/actions/jobs/11')) {
      return answering(200, {
        run_id: 1,
        steps: [
          { name: 'Install', conclusion: 'success' },
          { name: 'Build', conclusion: 'failure' },
        ],
      });
    }
    if (url.endsWith('/actions/jobs/11/logs')) {
      return new Response(LOG, { status: over.logs ?? 200 });
    }

    return answering(404, { message: 'Not Found' });
  });

afterEach(() => {
  vi.unstubAllGlobals();
  requested.length = 0;
});

describe('GitHubCheckRuns', () => {
  describe('the checks on the head of a pull request', () => {
    const headWith = (runs: readonly object[]) =>
      github({
        runs: { total_count: runs.length, check_runs: runs },
      });

    it('is passing once every check has passed, neutral or skipped ones too', async () => {
      headWith([
        { id: 1, name: 'test', status: 'completed', conclusion: 'success' },
        { id: 2, name: 'docs', status: 'completed', conclusion: 'skipped' },
        { id: 3, name: 'lint', status: 'completed', conclusion: 'neutral' },
      ]);

      const read = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(read.state).toBe('passing');
      expect(read.failed).toEqual([]);
    });

    it('is pending while a check has not finished, and names its status', async () => {
      headWith([
        { id: 1, name: 'test', status: 'completed', conclusion: 'success' },
        { id: 2, name: 'build', status: 'in_progress', conclusion: null },
        { id: 3, name: 'deploy', status: 'queued', conclusion: null },
      ]);

      const read = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(read.state).toBe('pending');
      expect(
        read.checks.map(({ name, state, status }) => ({ name, state, status })),
      ).toEqual([
        { name: 'test', state: 'passed', status: 'completed' },
        { name: 'build', state: 'pending', status: 'in_progress' },
        { name: 'deploy', state: 'pending', status: 'queued' },
      ]);
    });

    it('is failing once a check failed, even while others still run', async () => {
      headWith([
        { id: 1, name: 'build', status: 'in_progress', conclusion: null },
        { id: 2, name: 'lint', status: 'completed', conclusion: 'timed_out' },
      ]);

      const read = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(read.state).toBe('failing');
      expect(read.failed.map((each) => each.conclusion)).toEqual(['timed_out']);
    });

    it('is cancelled, not failing, when a check was cancelled and none failed', async () => {
      headWith([
        { id: 1, name: 'test', status: 'completed', conclusion: 'success' },
        { id: 2, name: 'build', status: 'completed', conclusion: 'cancelled' },
        { id: 3, name: 'lint', status: 'completed', conclusion: 'stale' },
      ]);

      const read = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(read.state).toBe('cancelled');
      expect(read.checks.map(({ name, state }) => ({ name, state }))).toEqual([
        { name: 'test', state: 'passed' },
        { name: 'build', state: 'cancelled' },
        { name: 'lint', state: 'cancelled' },
      ]);
      expect(read.failed).toEqual([]);
    });

    it('is none while GitHub reports no check on the head', async () => {
      headWith([]);

      const read = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(read).toMatchObject({ state: 'none', checks: [], failed: [] });
    });

    it('reads only the state of the head, without the step or log of a failed check', async () => {
      headWith([
        {
          id: 11,
          name: 'api / test',
          status: 'completed',
          conclusion: 'failure',
          app: { slug: 'github-actions' },
        },
        {
          id: 12,
          name: 'web / test',
          status: 'completed',
          conclusion: 'success',
        },
      ]);

      const read = await new GitHubCheckRuns(access).headState(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(read).toEqual({
        commit: 'abc123',
        state: 'failing',
        checks: [
          expect.objectContaining({ name: 'api / test', state: 'failed' }),
          expect.objectContaining({ name: 'web / test', state: 'passed' }),
        ],
      });
      expect(requested.some((url) => url.includes('/actions/jobs/'))).toBe(
        false,
      );
    });
  });

  describe('the failed checks on a pull request', () => {
    it('reads the checks on the head commit, with the failed step and the end of the log of each Actions job', async () => {
      github();

      expect(
        await new GitHubCheckRuns(access).onHead(WORKSPACE, PULL_REQUEST),
      ).toEqual({
        commit: 'abc123',
        state: 'failing',
        checks: [
          {
            name: 'web / build',
            state: 'failed',
            status: 'completed',
            conclusion: 'failure',
            url: 'https://github.com/acme/api/actions/runs/1/job/11',
          },
          {
            name: 'web / test',
            state: 'passed',
            status: 'completed',
            conclusion: 'success',
            url: null,
          },
          {
            name: 'CodeQL',
            state: 'failed',
            status: 'completed',
            conclusion: 'failure',
            url: 'https://github.com/acme/api/runs/13',
          },
        ],
        failed: [
          {
            name: 'web / build',
            conclusion: 'failure',
            url: 'https://github.com/acme/api/actions/runs/1/job/11',
            step: 'Build',
            summary: null,
            log: [
              '##[group]Run npm run build',
              'src/app.ts(3,1): error TS2322',
              '##[error]Process completed with exit code 2.',
            ].join('\n'),
            tests: [],
            failures: ['src/app.ts(3,1): error TS2322'],
            tested: 'merge',
          },
          {
            name: 'CodeQL',
            conclusion: 'failure',
            url: 'https://github.com/acme/api/runs/13',
            step: null,
            summary: '1 new alert\n\nUse of a weak hash.',
            log: null,
            tests: [],
            failures: [],
            tested: null,
          },
        ],
      });
      expect(requested).toContain(
        'https://api.github.com/repos/acme/api/commits/abc123/check-runs?filter=latest&per_page=100&page=1',
      );
    });

    it('still names a failed job whose log GitHub would not hand over', async () => {
      github({ logs: 403 });

      const { failed } = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(failed[0]).toMatchObject({ name: 'web / build', log: null });
    });

    it('still names a failed job when GitHub cannot be reached for its step or log', async () => {
      github({ unreachable: true });

      const { failed } = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(failed[0]).toMatchObject({
        name: 'web / build',
        step: null,
        log: null,
      });
    });

    it('reads every page of checks', async () => {
      const passed = Array.from({ length: 100 }, (_, index) => ({
        id: 100 + index,
        name: `test ${index}`,
        conclusion: 'success',
      }));
      vi.stubGlobal('fetch', async (url: string) => {
        requested.push(url);

        if (url.endsWith('/pulls/7')) {
          return answering(200, { head: { sha: 'abc123' } });
        }

        return answering(200, {
          total_count: 101,
          check_runs: url.endsWith('&page=1')
            ? passed
            : [{ id: 99, name: 'lint', conclusion: 'failure' }],
        });
      });

      const { failed } = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(failed.map((each) => each.name)).toEqual(['lint']);
    });

    it('keeps the end of a long log', async () => {
      const lines = Array.from(
        { length: 5_000 },
        (_, index) => `line ${index}`,
      );
      vi.stubGlobal('fetch', async (url: string) =>
        url.endsWith('/logs')
          ? new Response(lines.join('\n'))
          : url.endsWith('/pulls/7')
            ? answering(200, { head: { sha: 'abc123' } })
            : url.endsWith('/actions/jobs/11')
              ? answering(200, { steps: [] })
              : answering(200, RUNS),
      );

      const { failed } = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );
      const log = failed[0]?.log?.split('\n') ?? [];

      expect(log).toHaveLength(200);
      expect(log[log.length - 1]).toBe('line 4999');
    });

    it('refuses a pull request that is not on GitHub', async () => {
      await expect(
        new GitHubCheckRuns(access).onHead(
          WORKSPACE,
          PullRequestUrl.of('https://gitlab.com/acme/api/-/merge_requests/7'),
        ),
      ).rejects.toThrow(InvalidPullRequestError);
    });
  });

  describe('the failed checks of a check suite', () => {
    it('leaves out a check that was cancelled or went stale, as when a newer push superseded it', async () => {
      github({
        runs: {
          total_count: 3,
          check_runs: [
            {
              id: 1,
              name: 'build',
              status: 'completed',
              conclusion: 'failure',
            },
            {
              id: 2,
              name: 'test',
              status: 'completed',
              conclusion: 'cancelled',
            },
            { id: 3, name: 'lint', status: 'completed', conclusion: 'stale' },
          ],
        },
      });

      const failed = await new GitHubCheckRuns(access).failedInSuite(
        WORKSPACE,
        Repository.of('acme/api'),
        42,
      );

      expect(failed.map(({ name }) => name)).toEqual(['build']);
    });

    it('reads each failed check with its failed step and the end of its log', async () => {
      github();

      const failed = await new GitHubCheckRuns(access).failedInSuite(
        WORKSPACE,
        Repository.of('acme/api'),
        42,
      );

      expect(failed.map(({ name, step }) => ({ name, step }))).toEqual([
        { name: 'web / build', step: 'Build' },
        { name: 'CodeQL', step: null },
      ]);
      expect(failed[0]?.log).toContain('error TS2322');
      expect(failed[1]?.summary).toBe('1 new alert\n\nUse of a weak hash.');
    });

    it('still names a failed job when GitHub cannot be reached for its step or log', async () => {
      github({ unreachable: true });

      const [first] = await new GitHubCheckRuns(access).failedInSuite(
        WORKSPACE,
        Repository.of('acme/api'),
        42,
      );

      expect(first).toMatchObject({
        name: 'web / build',
        step: null,
        log: null,
      });
    });
  });

  describe('the log of a failed job', () => {
    const logged = async (log: string): Promise<string | null> => {
      vi.stubGlobal('fetch', async (url: string) =>
        url.endsWith('/logs')
          ? new Response(log)
          : url.endsWith('/actions/jobs/11')
            ? answering(200, { steps: [] })
            : answering(200, RUNS),
      );

      const first = firstOf(
        await new GitHubCheckRuns(access).failedInSuite(
          WORKSPACE,
          Repository.of('acme/api'),
          42,
        ),
      );

      return first?.log ?? null;
    };

    it('ends at the last error, without the clean-up after the failed step', async () => {
      expect(
        await logged(
          [
            '2026-11-08T23:19:40.0000000Z \u001b[31m✖ Ref mutated during render\u001b[39m',
            '2026-11-08T23:19:41.0000000Z ##[error]Process completed with exit code 1.',
            '2026-11-08T23:19:42.0000000Z Post job cleanup.',
            '2026-11-08T23:19:43.0000000Z [command]/usr/bin/git version',
          ].join('\n'),
        ),
      ).toBe(
        '✖ Ref mutated during render\n##[error]Process completed with exit code 1.',
      );
    });

    it('keeps the whole end when the log names no error', async () => {
      expect(await logged('one\ntwo')).toBe('one\ntwo');
    });

    it('removes terminal control codes', async () => {
      expect(await logged('\u001b[1G\u001b[Kadded 3 packages\u001b[?25l')).toBe(
        'added 3 packages',
      );
    });

    it('keeps the text of a terminal link and not its address', async () => {
      expect(
        await logged(
          'see \u001b]8;;https://ci.example.com/1\u0007the report\u001b]8;;\u0007',
        ),
      ).toBe('see the report');
    });

    it('is the same for the checks tool on a pull request', async () => {
      vi.stubGlobal('fetch', async (url: string) =>
        url.endsWith('/logs')
          ? new Response('failed\n##[error]exit 1\nPost job cleanup.')
          : url.endsWith('/pulls/7')
            ? answering(200, { head: { sha: 'abc123' } })
            : url.endsWith('/actions/jobs/11')
              ? answering(200, { steps: [] })
              : answering(200, RUNS),
      );

      const { failed } = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(failed[0]?.log).toBe('failed\n##[error]exit 1');
    });
  });

  describe('the failed tests of a failed job', () => {
    const PASSING_WORKSPACE = Array.from(
      { length: 250 },
      (_, at) =>
        `2026-12-03T00:29:20.0000000Z  ✓ test/web-${at}.test.ts (3 tests) 12ms`,
    );
    const WORKSPACES_LOG = [
      '2026-12-03T00:29:16.0000000Z \u001b[31m     \u001b[31m×\u001b[31m registers the same routes in the same order\u001b[39m 21ms',
      '2026-12-03T00:29:17.0000000Z \u001b[2m      Tests \u001b[22m \u001b[1m\u001b[31m1 failed\u001b[39m\u001b[22m | 1450 passed (1451)',
      '2026-12-03T00:29:17.0000000Z \u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m test/route-order.test.ts > route registration > registers the same routes in the same order',
      "2026-12-03T00:29:17.0000000Z \u001b[31m\u001b[1mAssertionError\u001b[22m: expected [ 'ALL /*', …(100) ] to deeply equal [ 'ALL /*', …(98) ]\u001b[39m",
      '2026-12-03T00:29:17.0000000Z \u001b[31m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\u001b[39m',
      ...PASSING_WORKSPACE,
      '2026-12-03T00:29:44.0000000Z ##[error]Process completed with exit code 1.',
    ].join('\n');

    const read = async (
      run: { status: number; event?: string } = {
        status: 200,
        event: 'push',
      },
    ) => {
      vi.stubGlobal('fetch', async (url: string) =>
        url.endsWith('/logs')
          ? new Response(WORKSPACES_LOG)
          : url.endsWith('/actions/jobs/11')
            ? answering(200, { run_id: 1, steps: [] })
            : url.endsWith('/actions/runs/1')
              ? answering(run.status, { event: run.event })
              : answering(200, RUNS),
      );

      return firstOf(
        await new GitHubCheckRuns(access).failedInSuite(
          WORKSPACE,
          Repository.of('acme/api'),
          42,
        ),
      );
    };

    it('names the failed tests and why they failed, though the end of the log is past them', async () => {
      const first = await read();

      expect(first?.log).not.toContain('route-order');
      expect(first?.tests).toEqual([
        'test/route-order.test.ts > route registration > registers the same routes in the same order',
      ]);
      expect(first?.failures).toEqual([
        'FAIL test/route-order.test.ts > route registration > registers the same routes in the same order',
        "AssertionError: expected [ 'ALL /*', …(100) ] to deeply equal [ 'ALL /*', …(98) ]",
        'Tests 1 failed | 1450 passed (1451)',
      ]);
    });

    it('says a job of a push workflow ran on the pushed commit, not on a merge', async () => {
      expect((await read())?.tested).toBe('head');
    });

    it('cannot tell what a job ran on for another event, or when GitHub would not return its run', async () => {
      expect(
        (await read({ status: 200, event: 'pull_request_target' }))?.tested,
      ).toBeNull();
      expect((await read({ status: 404 }))?.tested).toBeNull();
    });

    it('names no failed test when the log shows none', async () => {
      github();

      const [, codeQl] = await new GitHubCheckRuns(access).failedInSuite(
        WORKSPACE,
        Repository.of('acme/api'),
        42,
      );

      expect(codeQl).toMatchObject({ tests: [], failures: [], tested: null });
    });
  });

  describe('the checks on a branch', () => {
    it('reads the checks on the latest commit of the branch', async () => {
      github();

      const read = await new GitHubCheckRuns(access).branchState(
        WORKSPACE,
        Repository.of('acme/api'),
        'release/2026',
      );

      expect(read.commit).toBe('def456');
      expect(read.state).toBe('failing');
      expect(
        read.checks
          .filter((each) => each.state === 'failed')
          .map((each) => each.name),
      ).toEqual(['web / build', 'CodeQL']);
      expect(requested).toContain(
        'https://api.github.com/repos/acme/api/branches/release/2026',
      );
    });

    it('fails when GitHub would not return the branch', async () => {
      github();

      await expect(
        new GitHubCheckRuns(access).branchState(
          WORKSPACE,
          Repository.of('acme/api'),
          'gone',
        ),
      ).rejects.toThrow('GitHub would not return the branch gone of acme/api');
    });
  });

  describe('naming the latest commit of a branch', () => {
    it('reads it without the checks', async () => {
      github();

      expect(
        await new GitHubCheckRuns(access).branchHead(
          WORKSPACE,
          Repository.of('acme/api'),
          'release/2026',
        ),
      ).toBe('def456');
      expect(requested).toEqual([
        'https://api.github.com/repos/acme/api/branches/release/2026',
      ]);
    });

    it('knows none of a branch the repository does not have', async () => {
      github();

      expect(
        await new GitHubCheckRuns(access).branchHead(
          WORKSPACE,
          Repository.of('acme/api'),
          'gone',
        ),
      ).toBeNull();
    });
  });

  describe('how a failed check began', () => {
    const begun = async (
      job: object,
      conclusion = 'failure',
    ): Promise<SuiteFailedCheckDto | undefined> => {
      vi.stubGlobal('fetch', async (url: string) =>
        url.includes('/check-suites/42/check-runs')
          ? answering(200, {
              total_count: 1,
              check_runs: [
                {
                  id: 21,
                  name: 'api-test',
                  status: 'completed',
                  conclusion,
                  app: { slug: 'github-actions' },
                },
              ],
            })
          : url.endsWith('/actions/jobs/21')
            ? answering(200, job)
            : answering(404, { message: 'Not Found' }),
      );

      const [failed] = await new GitHubCheckRuns(access).failedInSuite(
        WORKSPACE,
        Repository.of('acme/api'),
        42,
      );

      return failed;
    };

    it('reads a job that GitHub ended before any step as run with no step, in its attempt of the workflow run', async () => {
      expect(
        await begun({ run_id: 5, run_attempt: 2, steps: [] }),
      ).toMatchObject({
        start: { kind: 'ran', steps: 0 },
        workflowRun: { id: 5, attempt: 2 },
      });
    });

    it('counts no skipped or unfinished step as run', async () => {
      expect(
        await begun({
          run_id: 5,
          steps: [
            { name: 'Set up job', conclusion: 'skipped' },
            { name: 'Test', conclusion: null },
          ],
        }),
      ).toMatchObject({ start: { kind: 'ran', steps: 0 } });
    });

    it('reads a startup failure as not started, whatever its job says', async () => {
      expect(await begun({}, 'startup_failure')).toMatchObject({
        start: { kind: 'not-started' },
      });
    });

    it('reads a job whose steps GitHub did not say as unread', async () => {
      expect(await begun({ run_id: 5 })).toMatchObject({
        start: { kind: 'unread' },
      });
    });
  });

  describe('running failed jobs again', () => {
    it('asks GitHub to run the failed jobs of the workflow run again', async () => {
      const sent: { url: string; method: string | undefined }[] = [];
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        sent.push({ url, method: init.method });

        return new Response(null, { status: 201 });
      });

      await new GitHubCheckRuns(access).rerunFailedJobs(
        WORKSPACE,
        Repository.of('acme/api'),
        5,
      );

      expect(sent).toEqual([
        {
          url: 'https://api.github.com/repos/acme/api/actions/runs/5/rerun-failed-jobs',
          method: 'POST',
        },
      ]);
    });

    it('fails when GitHub refuses, as without the permission Actions: write', async () => {
      vi.stubGlobal('fetch', async () =>
        answering(403, { message: 'Resource not accessible by integration' }),
      );

      await expect(
        new GitHubCheckRuns(access).rerunFailedJobs(
          WORKSPACE,
          Repository.of('acme/api'),
          5,
        ),
      ).rejects.toThrow('Resource not accessible by integration');
    });
  });

  describe('which logs it reads', () => {
    it('reads the logs of the first five Actions jobs, whatever fails before them', async () => {
      const other = Array.from({ length: 5 }, (_, at) => ({
        id: 200 + at,
        name: `scan ${at}`,
        conclusion: 'failure',
        app: { slug: 'sonarcloud' },
      }));
      github({
        runs: { total_count: 6, check_runs: [...other, RUNS.check_runs[0]] },
      });

      const { failed } = await new GitHubCheckRuns(access).onHead(
        WORKSPACE,
        PULL_REQUEST,
      );

      expect(failed[failed.length - 1]).toMatchObject({
        name: 'web / build',
        step: 'Build',
      });
    });
  });
});
