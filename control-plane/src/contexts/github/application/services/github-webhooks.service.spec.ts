import type { PullRequestActivity } from '@github/application/dto/pull-request-activity.dto';
import { CollaboratorRoleUnreadableError } from '@github/application/errors/collaborator-role-unreadable.error';
import type {
  CheckRunsPort,
  SuiteFailedCheckDto,
  HeadStateDto,
} from '@github/application/ports/check-runs.port';
import type {
  CollaboratorRole,
  RepositoryCollaboratorsPort,
} from '@github/application/ports/repository-collaborators.port';
import type {
  ParsedDelivery,
  WebhookEvent,
} from '@github/application/ports/webhook-parser.port';
import { GitHubWebhooks } from '@github/application/services/github-webhooks.service';
import type { PullRequestMergeability } from '@github/application/services/pull-request-mergeability.service';
import type { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import { GitHubConnection } from '@github/domain/aggregates/github-connection.aggregate';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import { GitHubInstallation } from '@github/domain/value-objects/github-installation.vo';
import { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const INSTALLED = GitHubInstallation.of('158876513');

const DELIVERY = { headers: {}, body: {}, raw: Buffer.from('{}') };

const COMMENT = {
  id: 300,
  url: 'https://github.com/acme/api/pull/7#discussion_r300',
  path: 'src/a.ts',
  subject: 'line' as const,
  side: 'new' as const,
  line: 12,
  startLine: 9,
  body: 'Why not a constant?',
  inReplyToId: 200,
  login: 'octocat',
  outside: false,
  byBot: false,
  writtenAt: new Date('2026-09-16T09:00:00Z'),
  updatedAt: new Date('2026-09-16T09:00:00Z'),
  commitId: 'abc1234',
};

const MERGED: Extract<WebhookEvent, { kind: 'pull-request-activity' }> = {
  kind: 'pull-request-activity',
  activity: {
    activity: 'merged',
    branch: 'spotlight/task_1',
    pullRequest: 'https://github.com/acme/api/pull/7',
    label: null,
    labelledWithOpening: false,
    details: null,
    reviewComment: null,
    speaker: null,
    ignoredAsBot: false,
    sentByBot: false,
    checkSuite: null,
    failedChecks: [],
    baseChecks: null,
    closedAt: null,
  },
};

const CLOSED: WebhookEvent = {
  kind: 'pull-request-closed',
  pullRequest: 'https://github.com/acme/api/pull/7',
  repository: 'acme/api',
  gitHubId: 707,
  merge: null,
  closedAt: null,
  snapshot: null,
};

const BUILD_FAILED: SuiteFailedCheckDto = {
  name: 'web / build',
  conclusion: 'failure',
  url: 'https://github.com/acme/api/actions/runs/1/job/11',
  step: 'Build',
  summary: null,
  log: 'src/app.ts(3,1): error TS2322',
  tests: [],
  failures: ['src/app.ts(3,1): error TS2322'],
  tested: 'merge',
  start: { kind: 'ran', steps: 4 },
  workflowRun: { id: 1, attempt: 1 },
};

const NEVER_STARTED = (
  name: string,
  run: number,
  attempt = 1,
): SuiteFailedCheckDto => ({
  name,
  conclusion: 'failure',
  url: null,
  step: null,
  summary: null,
  log: null,
  tests: [],
  failures: [],
  tested: null,
  start: { kind: 'ran', steps: 0 },
  workflowRun: { id: run, attempt },
});

const MAIN_RED: HeadStateDto = {
  commit: 'def456',
  state: 'failing',
  checks: [
    {
      name: 'web / build',
      state: 'failed',
      status: 'completed',
      conclusion: 'failure',
      url: null,
    },
    {
      name: 'lint',
      state: 'passed',
      status: 'completed',
      conclusion: 'success',
      url: null,
    },
  ],
};

const hooks = (
  parsed: ParsedDelivery,
  over: {
    connected?: boolean;
    signs?: boolean;
    closed?: () => Promise<void>;
    failedInSuite?: () => Promise<readonly SuiteFailedCheckDto[]>;
    branchState?: () => Promise<HeadStateDto>;
    branchHead?: () => Promise<string | null>;
    roleOf?: () => Promise<CollaboratorRole | null>;
  } = {},
) => {
  const connected = over.connected ?? true;
  const connections = {
    connectedWorkspaceOf: vi.fn(async () => (connected ? WORKSPACE : null)),
    of: vi.fn(async (id: WorkspaceId) =>
      connected
        ? GitHubConnection.rehydrate({
            workspaceId: id,
            installation: INSTALLED,
            version: 1,
          })
        : GitHubConnection.none(id),
    ),
    lockedConnectedWorkspaceOf: vi.fn(async () =>
      connected ? WORKSPACE : null,
    ),
    save: vi.fn<GitHubConnectionRepository['save']>(async () => {}),
  } satisfies GitHubConnectionRepository;
  const signature = { signs: vi.fn(() => over.signs ?? true) };
  const logger = partial<LoggerPort>({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  });
  const checkRuns = {
    onHead: vi.fn(),
    headState: vi.fn(),
    failedInSuite: vi.fn(over.failedInSuite ?? (async () => [BUILD_FAILED])),
    branchState: vi.fn(over.branchState ?? (async () => MAIN_RED)),
    branchHead: vi.fn(over.branchHead ?? (async () => null)),
    rerunFailedJobs: vi.fn(async () => {}),
    publish: vi.fn(),
  } satisfies CheckRunsPort;
  const visibilities = { record: vi.fn(async () => {}) };
  const collaborators = {
    roleOf: vi.fn<RepositoryCollaboratorsPort['roleOf']>(
      over.roleOf ?? (async () => null),
    ),
  } satisfies RepositoryCollaboratorsPort;
  const mergeability = { baseMoved: vi.fn(async () => {}) };
  const sync = {
    updateDetails: vi.fn(async () => {}),
    reviewed: vi.fn<PullRequestSync['reviewed']>(async () => {}),
    reviewDismissed: vi.fn(async () => {}),
    commented: vi.fn<PullRequestSync['commented']>(async () => {}),
    threadResolved: vi.fn(async () => {}),
    closed: vi.fn(over.closed ?? (async () => {})),
    reopened: vi.fn(async () => {}),
    pushed: vi.fn(async () => {}),
    checkSuiteCompleted: vi.fn(async () => {}),
    rerunAfterInfrastructureFailure: vi.fn(async () => {}),
    uninstalled: vi.fn(async () => 0),
  };

  return {
    service: new GitHubWebhooks(
      {
        idOf: () => 'd_1',
        signatureOf: ({ headers }) =>
          'x-unsigned' in headers ? undefined : 'sha256=abc',
        parse: () => parsed,
      },
      signature,
      connections,
      partial<PullRequestSync>(sync),
      logger,
      checkRuns,
      visibilities,
      partial<PullRequestMergeability>(mergeability),
      collaborators,
    ),
    collaborators,
    checkRuns,
    visibilities,
    mergeability,
    connections,
    sync,
    signature,
    logger,
  };
};

describe('GitHubWebhooks', () => {
  describe('verifying a delivery', () => {
    it('checks the signature over the bytes as received', () => {
      const { service, signature } = hooks({ installation: null, events: [] });

      expect(service.verifies(DELIVERY)).toBe(true);
      expect(signature.signs).toHaveBeenCalledWith(DELIVERY.raw, 'sha256=abc');
    });

    it('says whether a delivery has a signature, right or wrong', () => {
      const { service } = hooks({ installation: null, events: [] });

      expect(service.isSigned({})).toBe(true);
      expect(service.isSigned({ 'x-unsigned': '' })).toBe(false);
    });

    it('rejects a delivery without its bytes, or with a bad signature', () => {
      expect(
        hooks({ installation: null, events: [] }).service.verifies({
          ...DELIVERY,
          raw: null,
        }),
      ).toBe(false);
      expect(
        hooks(
          { installation: null, events: [] },
          { signs: false },
        ).service.verifies(DELIVERY),
      ).toBe(false);
    });
  });

  describe('routing to a workspace', () => {
    it('reads whose the installation the delivery names is', async () => {
      const { service, connections } = hooks({
        installation: '158876513',
        events: [],
      });

      expect(await service.workspaceOf(DELIVERY)).toEqual(WORKSPACE);
      expect(connections.connectedWorkspaceOf).toHaveBeenCalledWith(INSTALLED);
    });

    it('routes a delivery that names no installation nowhere', async () => {
      const { service, connections } = hooks({
        installation: null,
        events: [],
      });

      expect(await service.workspaceOf(DELIVERY)).toBeNull();
      expect(connections.connectedWorkspaceOf).not.toHaveBeenCalled();
    });
  });

  it('hands over only the pull request activity it received', async () => {
    const { service } = hooks({
      installation: '158876513',
      events: [{ kind: 'installation-removed' }, MERGED],
    });

    expect(await service.activityIn(DELIVERY)).toEqual([MERGED.activity]);
  });

  describe('hearing failed checks that name a branch and no pull request', () => {
    const ranOn = (head: string | null): ParsedDelivery => ({
      installation: '158876513',
      events: [
        {
          kind: 'pull-request-activity',
          activity: {
            ...MERGED.activity,
            activity: 'checks-failed',
            pullRequest: null,
            checkSuite: {
              id: 42,
              repository: 'acme/api',
              base: null,
              head,
              conclusion: 'failure',
              completedAt: null,
            },
          },
        },
      ],
    });

    it('hears those of a branch of the repository', async () => {
      const { service, checkRuns } = hooks(ranOn('abc1234'), {
        branchHead: async () => 'abc1234',
      });

      expect(await service.activityIn(DELIVERY)).toHaveLength(1);
      expect(checkRuns.branchHead).toHaveBeenCalledWith(
        WORKSPACE,
        expect.objectContaining({ value: 'acme/api' }),
        'spotlight/task_1',
      );
    });

    it.each([
      ['a fork that named its branch like a task', 'bad5678', 'abc1234'],
      ['a branch the repository does not have', 'bad5678', null],
      ['a commit GitHub does not name', null, 'abc1234'],
    ])('passes over those of %s', async (_from, head, tip) => {
      const { service, checkRuns, logger } = hooks(ranOn(head), {
        branchHead: async () => tip,
      });

      expect(await service.activityIn(DELIVERY)).toEqual([]);
      expect(logger.info).toHaveBeenCalledOnce();
      expect(checkRuns.failedInSuite).not.toHaveBeenCalled();
    });

    it('has the webhook retried when GitHub fails for a moment', async () => {
      const { service } = hooks(ranOn('abc1234'), {
        branchHead: async () => {
          throw new UpstreamError('GitHub would not return the branch', '502');
        },
      });

      await expect(service.activityIn(DELIVERY)).rejects.toBeInstanceOf(
        UpstreamError,
      );
    });
  });

  describe('naming the checks that failed', () => {
    const FAILED: WebhookEvent = {
      kind: 'pull-request-activity',
      activity: {
        ...MERGED.activity,
        activity: 'checks-failed',
        checkSuite: {
          id: 42,
          repository: 'acme/api',
          base: 'main',
          head: null,
          conclusion: 'failure',
          completedAt: null,
        },
      },
    };

    describe('when the branch may have a newer commit', () => {
      const FAILING = 'a'.repeat(40);
      const NEWER = 'b'.repeat(40);
      const ranOn = (
        head: string | null,
        branch: string | null = 'feat/a',
      ) => ({
        installation: '158876513',
        events: [
          {
            ...FAILED,
            activity: {
              ...FAILED.activity,
              branch,
              checkSuite: FAILED.activity.checkSuite && {
                ...FAILED.activity.checkSuite,
                head,
              },
            },
          },
        ],
      });

      it('passes over the checks of a commit that a push replaced, and neither reads their logs nor runs them again', async () => {
        const { service, checkRuns, sync, logger } = hooks(ranOn(FAILING), {
          branchHead: async () => NEWER,
        });

        expect(await service.activityIn(DELIVERY)).toEqual([]);
        expect(checkRuns.branchHead).toHaveBeenCalledWith(
          WORKSPACE,
          expect.objectContaining({ value: 'acme/api' }),
          'feat/a',
        );
        expect(checkRuns.failedInSuite).not.toHaveBeenCalled();
        expect(sync.rerunAfterInfrastructureFailure).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalled();
      });

      it('hears those of the latest commit, also one whose push Spotlight has not heard of', async () => {
        const { service, sync } = hooks(ranOn(NEWER), {
          branchHead: async () => NEWER,
        });

        expect(await service.activityIn(DELIVERY)).toHaveLength(1);
        expect(sync.pushed).not.toHaveBeenCalled();
      });

      it('hears a new run of them when a forced push brought the commit back', async () => {
        let head = NEWER;
        const { service } = hooks(ranOn(FAILING), {
          branchHead: async () => head,
        });

        expect(await service.activityIn(DELIVERY)).toEqual([]);
        head = FAILING;
        expect(
          await service.activityIn({
            ...DELIVERY,
            headers: { ...DELIVERY.headers, 'x-github-delivery': 'delivery_2' },
          }),
        ).toHaveLength(1);
      });

      it('passes over them at a later try, once a push came between', async () => {
        let head = FAILING;
        const { service } = hooks(ranOn(FAILING), {
          branchHead: async () => head,
        });

        expect(await service.activityIn(DELIVERY)).toHaveLength(1);
        head = NEWER;
        expect(await service.activityIn(DELIVERY)).toEqual([]);
      });

      it('hears them when GitHub does not say what the latest commit is', async () => {
        const { service, logger } = hooks(ranOn(FAILING), {
          branchHead: async () => {
            throw new UpstreamError(
              'GitHub would not return the branch',
              '502',
            );
          },
        });

        expect(
          firstOf(await service.activityIn(DELIVERY))?.failedChecks,
        ).toHaveLength(1);
        expect(logger.warn).toHaveBeenCalled();
      });

      it('hears them when the branch is gone', async () => {
        const { service } = hooks(ranOn(FAILING), {
          branchHead: async () => null,
        });

        expect(await service.activityIn(DELIVERY)).toHaveLength(1);
      });

      it.each([
        ['commit', ranOn(null)],
        ['branch', ranOn(FAILING, null)],
      ])(
        'hears them, and asks nothing, when no %s is named',
        async (_, read) => {
          const { service, checkRuns } = hooks(read, {
            branchHead: async () => NEWER,
          });

          expect(await service.activityIn(DELIVERY)).toHaveLength(1);
          expect(checkRuns.branchHead).not.toHaveBeenCalled();
        },
      );
    });

    it('asks GitHub which checks of the suite failed, at which step, and how their logs end', async () => {
      const { service, checkRuns } = hooks({
        installation: '158876513',
        events: [FAILED],
      });

      const read = firstOf(await service.activityIn(DELIVERY));

      expect(read?.failedChecks).toEqual([
        {
          name: 'web / build',
          step: 'Build',
          summary: null,
          log: 'src/app.ts(3,1): error TS2322',
          tests: [],
          failures: ['src/app.ts(3,1): error TS2322'],
          tested: 'merge',
          cause: 'code',
        },
      ]);
      expect(checkRuns.failedInSuite).toHaveBeenCalledWith(
        WORKSPACE,
        Repository.of('acme/api'),
        42,
      );
    });

    it('reads the latest checks of the base branch, so the agent knows when it is red too', async () => {
      const { service, checkRuns } = hooks({
        installation: '158876513',
        events: [FAILED],
      });

      const read = firstOf(await service.activityIn(DELIVERY));

      expect(read?.baseChecks).toEqual({
        branch: 'main',
        commit: 'def456',
        state: 'failing',
        failed: ['web / build'],
      });
      expect(checkRuns.branchState).toHaveBeenCalledWith(
        WORKSPACE,
        Repository.of('acme/api'),
        'main',
      );
    });

    it('still names the failed checks when it cannot read the base branch', async () => {
      const { service, logger } = hooks(
        { installation: '158876513', events: [FAILED] },
        {
          branchState: async () => {
            throw new Error('Branch not found');
          },
        },
      );

      const read = firstOf(await service.activityIn(DELIVERY));

      expect(read?.baseChecks).toBeNull();
      expect(read?.failedChecks.map((each) => each.name)).toEqual([
        'web / build',
      ]);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('reads no base branch that GitHub did not name', async () => {
      const { service, checkRuns } = hooks({
        installation: '158876513',
        events: [
          {
            kind: 'pull-request-activity',
            activity: {
              ...MERGED.activity,
              activity: 'checks-failed',
              checkSuite: {
                id: 42,
                repository: 'acme/api',
                base: null,
                head: null,
                conclusion: 'failure',
                completedAt: null,
              },
            },
          },
        ],
      });

      const read = firstOf(await service.activityIn(DELIVERY));

      expect(read?.baseChecks).toBeNull();
      expect(checkRuns.branchState).not.toHaveBeenCalled();
    });

    it('still hands over the failure when GitHub would not name the checks', async () => {
      const { service, logger } = hooks(
        { installation: '158876513', events: [FAILED] },
        {
          failedInSuite: async () => {
            throw new Error('Resource not accessible by integration');
          },
        },
      );

      const read = firstOf(await service.activityIn(DELIVERY));

      expect(read?.activity).toBe('checks-failed');
      expect(read?.failedChecks).toEqual([]);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('keeps the names it read on the suite of the stored pull request, with no further call to GitHub', async () => {
      const suite = {
        id: 42,
        head: 'a'.repeat(40),
        app: 'GitHub Actions',
        conclusion: 'failure',
        completedAt: new Date('2026-11-30T22:11:59Z'),
      };
      const { service, sync, checkRuns } = hooks({
        installation: '158876513',
        events: [
          FAILED,
          {
            kind: 'check-suite-completed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            suite,
          },
        ],
      });

      await service.activityIn(DELIVERY);

      expect(sync.checkSuiteCompleted).toHaveBeenCalledWith(
        {
          installation: GitHubInstallation.of('158876513'),
          workspaceId: WORKSPACE,
        },
        'https://github.com/acme/api/pull/7',
        { ...suite, failed: ['web / build'] },
      );
      expect(checkRuns.failedInSuite).toHaveBeenCalledTimes(1);
      expect(checkRuns.onHead).not.toHaveBeenCalled();
      expect(checkRuns.headState).not.toHaveBeenCalled();
    });

    it('still names the checks when it cannot keep their names', async () => {
      const { service, sync } = hooks({
        installation: '158876513',
        events: [
          FAILED,
          {
            kind: 'check-suite-completed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            suite: {
              id: 42,
              head: 'a'.repeat(40),
              app: null,
              conclusion: 'failure',
              completedAt: new Date('2026-11-30T22:11:59Z'),
            },
          },
        ],
      });
      sync.checkSuiteCompleted.mockRejectedValueOnce(new Error('conflict'));

      const read = firstOf(await service.activityIn(DELIVERY));

      expect(read?.failedChecks.map((each) => each.name)).toEqual([
        'web / build',
      ]);
    });

    describe('when every check failed on GitHub before it started', () => {
      const suite = {
        id: 42,
        head: 'a'.repeat(40),
        app: 'GitHub Actions',
        conclusion: 'failure',
        completedAt: new Date('2026-12-10T09:49:00Z'),
      };
      const COMPLETED: WebhookEvent = {
        kind: 'check-suite-completed',
        pullRequest: 'https://github.com/acme/api/pull/7',
        suite,
      };

      it('hands nothing to the line and runs the failed jobs again a minute later', async () => {
        const { service, sync } = hooks(
          { installation: '158876513', events: [FAILED, COMPLETED] },
          {
            failedInSuite: async () => [
              NEVER_STARTED('api-test (1)', 7),
              NEVER_STARTED('api-test (2)', 7),
              { ...NEVER_STARTED('check', 8), start: { kind: 'not-started' } },
            ],
          },
        );

        expect(await service.activityIn(DELIVERY)).toEqual([]);
        expect(sync.rerunAfterInfrastructureFailure).toHaveBeenCalledWith(
          {
            installation: GitHubInstallation.of('158876513'),
            workspaceId: WORKSPACE,
          },
          'https://github.com/acme/api/pull/7',
          suite.head,
          {
            suite: 42,
            runs: [7, 8],
            checks: ['api-test (1)', 'api-test (2)', 'check'],
            failedAt: suite.completedAt,
            dueAt: new Date('2026-12-10T09:50:00Z'),
          },
        );
      });

      it('waits longer after each run that failed so', async () => {
        const { service, sync } = hooks(
          { installation: '158876513', events: [FAILED, COMPLETED] },
          { failedInSuite: async () => [NEVER_STARTED('check', 8, 3)] },
        );

        await service.activityIn(DELIVERY);

        expect(sync.rerunAfterInfrastructureFailure).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            dueAt: new Date('2026-12-10T10:04:00Z'),
          }),
        );
      });

      it('hands it to the line, saying GitHub stopped it, past the last run again', async () => {
        const { service, sync, logger } = hooks(
          { installation: '158876513', events: [FAILED, COMPLETED] },
          { failedInSuite: async () => [NEVER_STARTED('check', 8, 4)] },
        );

        const read = firstOf(await service.activityIn(DELIVERY));

        expect(read?.activity).toBe('checks-failed');
        expect(read?.failedChecks.map((each) => each.cause)).toEqual([
          'infrastructure',
        ]);
        expect(sync.rerunAfterInfrastructureFailure).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalled();
      });

      it('hands it to the line when it cannot tell which run to run again', async () => {
        const { service, sync } = hooks(
          { installation: '158876513', events: [FAILED, COMPLETED] },
          {
            failedInSuite: async () => [
              { ...NEVER_STARTED('check', 8), workflowRun: null },
            ],
          },
        );

        const read = firstOf(await service.activityIn(DELIVERY));

        expect(read?.activity).toBe('checks-failed');
        expect(read?.failedChecks.map((each) => each.cause)).toEqual([
          'infrastructure',
        ]);
        expect(sync.rerunAfterInfrastructureFailure).not.toHaveBeenCalled();
      });

      it('hands the failure to the line when one check ran a step', async () => {
        const { service, sync } = hooks(
          { installation: '158876513', events: [FAILED, COMPLETED] },
          {
            failedInSuite: async () => [
              NEVER_STARTED('ci-ok', 8),
              BUILD_FAILED,
            ],
          },
        );

        const read = firstOf(await service.activityIn(DELIVERY));

        expect(read?.activity).toBe('checks-failed');
        expect(sync.rerunAfterInfrastructureFailure).not.toHaveBeenCalled();
      });

      it.each([
        ['runs one that timed out before any step again', 0, false],
        ['hands one that timed out in a step to the line', 3, true],
      ])('%s', async (_what, steps, told) => {
        const { service, sync } = hooks(
          {
            installation: '158876513',
            events: [
              {
                ...FAILED,
                activity: {
                  ...FAILED.activity,
                  checkSuite: FAILED.activity.checkSuite && {
                    ...FAILED.activity.checkSuite,
                    conclusion: 'timed_out',
                  },
                },
              },
              { ...COMPLETED, suite: { ...suite, conclusion: 'timed_out' } },
            ],
          },
          {
            failedInSuite: async () => [
              {
                ...NEVER_STARTED('check', 8),
                conclusion: 'timed_out',
                start: { kind: 'ran', steps },
              },
            ],
          },
        );

        expect(await service.activityIn(DELIVERY)).toHaveLength(told ? 1 : 0);
        expect(sync.rerunAfterInfrastructureFailure).toHaveBeenCalledTimes(
          told ? 0 : 1,
        );
      });

      it('hands the failure to the line when it could not read how a check began', async () => {
        const { service } = hooks(
          { installation: '158876513', events: [FAILED, COMPLETED] },
          {
            failedInSuite: async () => [
              { ...NEVER_STARTED('check', 8), start: { kind: 'unread' } },
            ],
          },
        );

        expect(firstOf(await service.activityIn(DELIVERY))?.activity).toBe(
          'checks-failed',
        );
      });
    });

    it('asks nothing of GitHub for other activity', async () => {
      const { service, checkRuns } = hooks({
        installation: '158876513',
        events: [MERGED],
      });

      await service.activityIn(DELIVERY);

      expect(checkRuns.failedInSuite).not.toHaveBeenCalled();
    });
  });

  describe('hearing who comments on a public repository', () => {
    const said = (over: Partial<PullRequestActivity> = {}): ParsedDelivery => ({
      installation: '158876513',
      events: [
        {
          kind: 'pull-request-activity',
          activity: {
            ...MERGED.activity,
            activity: 'commented',
            details: {
              title: 'Add a filter',
              body: null,
              author: 'spotlight[bot]',
              authorAssociation: 'COLLABORATOR',
              draft: false,
              merged: false,
            },
            speaker: {
              login: 'stranger',
              outside: true,
              repositoryIsPrivate: false,
            },
            ...over,
          },
        },
      ],
    });

    it.each(['commented', 'changes-requested'] as const)(
      'passes over what a stranger said (%s)',
      async (activity) => {
        const { service, logger } = hooks(said({ activity }), {
          roleOf: async () => 'read',
        });

        expect(await service.activityIn(DELIVERY)).toEqual([]);
        expect(logger.info).toHaveBeenCalledOnce();
      },
    );

    it('has the webhook retried when GitHub fails for a moment, so that no words of a member are lost', async () => {
      const { service } = hooks(said(), {
        roleOf: async () => {
          throw new UpstreamError('GitHub would not return the role', '502');
        },
      });

      await expect(service.activityIn(DELIVERY)).rejects.toBeInstanceOf(
        UpstreamError,
      );
    });

    it('passes over the words when the installation may not read who belongs', async () => {
      const { service, logger } = hooks(said(), {
        roleOf: async () => {
          throw new CollaboratorRoleUnreadableError(
            'GitHub would not return the role',
            'Resource not accessible by integration',
          );
        },
      });

      expect(await service.activityIn(DELIVERY)).toEqual([]);
      expect(logger.error).toHaveBeenCalledOnce();
    });

    it('hears a member whose membership the webhook does not show', async () => {
      const { service, collaborators } = hooks(said(), {
        roleOf: async () => 'write',
      });

      expect(await service.activityIn(DELIVERY)).toHaveLength(1);
      expect(collaborators.roleOf).toHaveBeenCalledWith(
        WORKSPACE,
        expect.objectContaining({ value: 'acme/api' }),
        'stranger',
      );
    });

    it.each([
      [
        'a member',
        {
          speaker: {
            login: 'octocat',
            outside: false,
            repositoryIsPrivate: false,
          },
        },
      ],
      ['a bot, which is told apart later', { sentByBot: true }],
      [
        'anyone on a private repository',
        {
          speaker: { login: 'guest', outside: true, repositoryIsPrivate: true },
        },
      ],
      [
        'whoever opened the pull request',
        {
          speaker: {
            login: 'Spotlight[bot]',
            outside: true,
            repositoryIsPrivate: false,
          },
        },
      ],
    ])('hears %s without asking GitHub', async (_who, over) => {
      const { service, collaborators } = hooks(said(over));

      expect(await service.activityIn(DELIVERY)).toHaveLength(1);
      expect(collaborators.roleOf).not.toHaveBeenCalled();
    });
  });

  describe('receiving a push to a branch', () => {
    const PUSHED: WebhookEvent = {
      kind: 'branch-pushed',
      repository: 'acme/api',
      branch: 'feat/a',
      defaultBranch: 'main',
    };

    it('records that the base of the open pull requests that merge into it moved', async () => {
      const { service, mergeability } = hooks({
        installation: '158876513',
        events: [PUSHED],
      });

      await service.receive(DELIVERY);

      expect(mergeability.baseMoved).toHaveBeenCalledWith(
        { installation: INSTALLED, workspaceId: WORKSPACE },
        Repository.of('acme/api'),
        'feat/a',
        'main',
      );
    });

    it('hands over no activity for it, so reading the delivery waits on nothing', async () => {
      const { service, mergeability } = hooks({
        installation: '158876513',
        events: [PUSHED],
      });

      expect(await service.activityIn(DELIVERY)).toEqual([]);
      expect(mergeability.baseMoved).not.toHaveBeenCalled();
    });
  });

  describe('receiving', () => {
    it.each(['public', 'private'] as const)(
      'records that a repository turned %s',
      async (visibility) => {
        const { service, visibilities } = hooks({
          installation: '158876513',
          events: [
            {
              kind: 'repository-visibility',
              repository: 'acme/api',
              visibility,
            },
          ],
        });

        await service.receive(DELIVERY);

        expect(visibilities.record).toHaveBeenCalledWith(
          Repository.of('acme/api'),
          visibility,
        );
      },
    );

    it('ignores a visibility change from an installation that is not connected', async () => {
      const { service, visibilities } = hooks(
        {
          installation: '158876513',
          events: [
            {
              kind: 'repository-visibility',
              repository: 'acme/api',
              visibility: 'private',
            },
          ],
        },
        { connected: false },
      );

      await service.receive(DELIVERY);

      expect(visibilities.record).not.toHaveBeenCalled();
    });

    it('lets go of an installation GitHub removed, saying so', async () => {
      const { service, connections } = hooks({
        installation: '158876513',
        events: [{ kind: 'installation-removed' }],
      });

      await service.receive(DELIVERY);

      const [saved] = connections.save.mock.calls[0];
      expect(saved.installation).toBeNull();
      expect(saved.pullEvents().map((each) => each.kind)).toEqual([
        'workspace.disconnected',
      ]);
    });

    it('leaves purging the pull requests of a removed installation to the disconnection it says', async () => {
      const { service, sync } = hooks({
        installation: '158876513',
        events: [{ kind: 'installation-removed' }],
      });

      await service.receive(DELIVERY);

      expect(sync.uninstalled).not.toHaveBeenCalled();
    });

    it('records that a review was dismissed', async () => {
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'pull-request-review-dismissed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            id: 900,
            snapshot: null,
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.reviewDismissed).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        900,
      );
    });

    it('saves nothing where no workspace connected that installation', async () => {
      const { service, connections } = hooks(
        {
          installation: '158876513',
          events: [{ kind: 'installation-removed' }],
        },
        { connected: false },
      );

      await service.receive(DELIVERY);

      expect(connections.save).not.toHaveBeenCalled();
    });

    it('records a review comment with what it says, for the pull request to say it was received', async () => {
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'review-comment',
            action: 'created',
            pullRequest: 'https://github.com/acme/api/pull/7',
            comment: COMMENT,
            snapshot: null,
          },
        ],
      });

      await service.receive(DELIVERY);

      const { id, inReplyToId, login, byBot, ...details } = COMMENT;
      expect(sync.commented).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        {
          id,
          on: 'line',
          action: 'created',
          login,
          inReplyToId,
          byBot,
          details,
        },
      );
    });

    it('records that a pull request closed, for the pull request to say so', async () => {
      const closedAt = new Date('2026-09-21T09:30:00Z');
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'pull-request-closed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            repository: 'acme/api',
            gitHubId: 707,
            merge: { commit: 'c'.repeat(40) },
            closedAt,
            snapshot: null,
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.closed).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        {
          repository: Repository.of('acme/api'),
          gitHubId: 707,
          merge: { commit: 'c'.repeat(40) },
          closedAt,
        },
      );
    });

    it('records that a pull request reopened, for the pull request to say so', async () => {
      const reopenedAt = new Date('2026-09-22T09:30:00Z');
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'pull-request-reopened',
            pullRequest: 'https://github.com/acme/api/pull/7',
            repository: 'acme/api',
            gitHubId: 707,
            reopenedAt,
            snapshot: null,
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.reopened).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        { repository: Repository.of('acme/api'), gitHubId: 707, reopenedAt },
      );
    });

    it('records a push to a pull request, with its head and base tip', async () => {
      const pushedAt = new Date('2026-11-16T10:00:00Z');
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'pull-request-pushed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            repository: 'acme/api',
            head: 'a'.repeat(40),
            baseTip: 'b'.repeat(40),
            pushedBy: 'ada',
            byBot: false,
            pushedAt,
            snapshot: null,
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.pushed).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        null,
        'https://github.com/acme/api/pull/7',
        {
          repository: Repository.of('acme/api'),
          head: 'a'.repeat(40),
          baseTip: 'b'.repeat(40),
          pushedBy: 'ada',
          byBot: false,
          pushedAt,
        },
      );
    });

    it('records a completed check suite on the pull request it ran for', async () => {
      const suite = {
        id: 42,
        head: 'a'.repeat(40),
        app: 'GitHub Actions',
        conclusion: 'failure',
        completedAt: new Date('2026-11-30T22:11:59Z'),
      };
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'check-suite-completed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            suite,
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.checkSuiteCompleted).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        suite,
      );
    });

    it('records every pull request it receives, whether or not a task owns it', async () => {
      const snapshot = {
        url: PullRequestUrl.of('https://github.com/acme/api/pull/8'),
        repository: Repository.of('acme/api'),
        number: 8,
        title: 'Tidy the router',
        body: null,
        author: 'ada',
        authorIsBot: false,
        base: null,
        branch: 'tidy-router',
        size: { additions: 10, deletions: 2, changedFiles: 1 },
        openedAt: new Date('2026-09-21T08:00:00Z'),
        draft: false,
        markedReadyAt: null,
        markedDraftAt: null,
        state: 'open' as const,
        closedAt: null,
        updatedAt: new Date('2026-09-21T08:30:00Z'),
        gitHubId: null,
        mergeCommit: null,
      };
      const { service, sync } = hooks({
        installation: '42',
        events: [{ kind: 'pull-request', snapshot }],
      });

      await service.receive(DELIVERY);

      expect(sync.updateDetails).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        snapshot,
      );
    });

    it('records a review on the pull request it belongs to', async () => {
      const submittedAt = new Date('2026-09-21T09:30:00Z');
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'pull-request-reviewed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            id: 900,
            snapshot: null,
            state: 'approved',
            body: '',
            login: 'ada',
            byBot: false,
            outside: false,
            submittedAt,
            commitId: 'abc1234',
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.reviewed).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        {
          id: 900,
          state: 'approved',
          login: 'ada',
          byBot: false,
          at: submittedAt,
        },
        { body: '', outside: false, commitId: 'abc1234' },
      );
    });

    describe('deciding whether the author belongs to the repository', () => {
      const commentedBy = (over: Partial<typeof COMMENT>): ParsedDelivery => ({
        installation: '42',
        events: [
          {
            kind: 'review-comment',
            action: 'created',
            pullRequest: 'https://github.com/acme/api/pull/7',
            comment: { ...COMMENT, ...over },
            snapshot: null,
          },
        ],
      });

      const reviewedBy = (body: string): ParsedDelivery => ({
        installation: '42',
        events: [
          {
            kind: 'pull-request-reviewed',
            pullRequest: 'https://github.com/acme/api/pull/7',
            id: 900,
            snapshot: null,
            state: 'changes-requested',
            body,
            login: 'grace',
            byBot: false,
            outside: true,
            submittedAt: null,
            commitId: null,
          },
        ],
      });

      const outsideIn = (
        calls: readonly Parameters<PullRequestSync['commented']>[],
      ): unknown => calls.map((call) => call[3].details?.outside);

      it('counts an org member whose membership is private as inside, asking GitHub for their role', async () => {
        const { service, sync, collaborators } = hooks(
          commentedBy({ outside: true }),
          { roleOf: async () => 'write' },
        );

        await service.receive(DELIVERY);

        expect(collaborators.roleOf).toHaveBeenCalledWith(
          WORKSPACE,
          Repository.of('acme/api'),
          'octocat',
        );
        expect(outsideIn(sync.commented.mock.calls)).toEqual([false]);
      });

      it('keeps a person GitHub gives no role on the repository outside', async () => {
        const { service, sync } = hooks(commentedBy({ outside: true }), {
          roleOf: async () => null,
        });

        await service.receive(DELIVERY);

        expect(outsideIn(sync.commented.mock.calls)).toEqual([true]);
      });

      it('keeps a person who can only read a public repository outside', async () => {
        const { service, sync } = hooks(commentedBy({ outside: true }), {
          roleOf: async () => 'read',
        });

        await service.receive(DELIVERY);

        expect(outsideIn(sync.commented.mock.calls)).toEqual([true]);
      });

      it('never asks GitHub about a bot', async () => {
        const { service, sync, collaborators } = hooks(
          commentedBy({ outside: true, byBot: true }),
          { roleOf: async () => 'admin' },
        );

        await service.receive(DELIVERY);

        expect(collaborators.roleOf).not.toHaveBeenCalled();
        expect(outsideIn(sync.commented.mock.calls)).toEqual([true]);
      });

      it('trusts a payload that already says the author belongs', async () => {
        const { service, sync, collaborators } = hooks(
          commentedBy({ outside: false }),
        );

        await service.receive(DELIVERY);

        expect(collaborators.roleOf).not.toHaveBeenCalled();
        expect(outsideIn(sync.commented.mock.calls)).toEqual([false]);
      });

      it('keeps the author outside when GitHub would not say', async () => {
        const { service, sync, logger } = hooks(
          commentedBy({ outside: true }),
          {
            roleOf: async () => {
              throw new Error('Resource not accessible by integration');
            },
          },
        );

        await service.receive(DELIVERY);

        expect(outsideIn(sync.commented.mock.calls)).toEqual([true]);
        expect(logger.warn).toHaveBeenCalled();
      });

      it('says loudly when the installation may not read who belongs', async () => {
        const { service, sync, logger } = hooks(
          commentedBy({ outside: true }),
          {
            roleOf: async () => {
              throw new CollaboratorRoleUnreadableError(
                'GitHub would not return the role of octocat on acme/api',
                'Resource not accessible by integration',
              );
            },
          },
        );

        await service.receive(DELIVERY);

        expect(outsideIn(sync.commented.mock.calls)).toEqual([true]);
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ cause: 'not-permitted', login: 'octocat' }),
          expect.stringContaining('would not let Spotlight read'),
        );
        expect(logger.warn).not.toHaveBeenCalled();
      });

      it('hands a review’s body on with whether its author belongs', async () => {
        const { service, sync } = hooks(
          reviewedBy('The README must list every page'),
          { roleOf: async () => 'maintain' },
        );

        await service.receive(DELIVERY);

        expect(sync.reviewed.mock.calls[0]?.[4]).toEqual({
          body: 'The README must list every page',
          outside: false,
          commitId: null,
        });
      });

      it('asks nothing of GitHub for a review without a body', async () => {
        const { service, sync, collaborators } = hooks(reviewedBy(''), {
          roleOf: async () => 'maintain',
        });

        await service.receive(DELIVERY);

        expect(collaborators.roleOf).not.toHaveBeenCalled();
        expect(sync.reviewed.mock.calls[0]?.[4]).toEqual({
          body: '',
          outside: true,
          commitId: null,
        });
      });

      it('counts a pull request author whose org membership is private as inside', async () => {
        const { service } = hooks(
          {
            installation: '42',
            events: [
              {
                ...MERGED,
                activity: {
                  ...MERGED.activity,
                  activity: 'opened',
                  details: {
                    title: 'Add a timeout',
                    body: null,
                    author: 'grace',
                    authorAssociation: 'CONTRIBUTOR',
                    draft: false,
                    merged: false,
                  },
                },
              },
            ],
          },
          { roleOf: async () => 'triage' },
        );

        const read = firstOf(await service.activityIn(DELIVERY));

        expect(read?.details?.authorAssociation).toBe('COLLABORATOR');
      });

      it('keeps a pull request author GitHub gives no role outside', async () => {
        const { service } = hooks(
          {
            installation: '42',
            events: [
              {
                ...MERGED,
                activity: {
                  ...MERGED.activity,
                  activity: 'opened',
                  details: {
                    title: 'Add a timeout',
                    body: null,
                    author: 'stranger',
                    authorAssociation: 'NONE',
                    draft: false,
                    merged: false,
                  },
                },
              },
            ],
          },
          { roleOf: async () => null },
        );

        const read = firstOf(await service.activityIn(DELIVERY));

        expect(read?.details?.authorAssociation).toBe('NONE');
      });
    });

    it('records a review comment on the pull request it was left on', async () => {
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'review-comment',
            action: 'deleted',
            pullRequest: 'https://github.com/acme/api/pull/7',
            comment: COMMENT,
            snapshot: null,
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.commented).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        {
          id: 300,
          on: 'line',
          action: 'deleted',
          login: 'octocat',
          inReplyToId: 200,
          byBot: false,
          details: {
            url: COMMENT.url,
            path: COMMENT.path,
            subject: 'line',
            side: 'new',
            line: 12,
            startLine: 9,
            body: COMMENT.body,
            outside: false,
            writtenAt: COMMENT.writtenAt,
            updatedAt: COMMENT.updatedAt,
            commitId: COMMENT.commitId,
          },
        },
      );
    });

    it('records a conversation comment on the pull request it was left on', async () => {
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'conversation-comment',
            action: 'created',
            pullRequest: 'https://github.com/acme/api/pull/7',
            comment: { id: 400, login: 'coderabbitai[bot]', byBot: true },
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.commented).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        {
          id: 400,
          on: 'conversation',
          action: 'created',
          login: 'coderabbitai[bot]',
          inReplyToId: null,
          byBot: true,
          details: null,
        },
      );
    });

    it('records a review thread resolved on the pull request it is on', async () => {
      const thread = PullRequestThread.of({
        id: 'PRRT_1',
        firstCommentId: 300,
        login: 'coderabbitai[bot]',
        byBot: true,
        resolved: true,
      });
      const { service, sync } = hooks({
        installation: '42',
        events: [
          {
            kind: 'review-thread',
            pullRequest: 'https://github.com/acme/api/pull/7',
            thread,
            snapshot: null,
          },
        ],
      });

      await service.receive(DELIVERY);

      expect(sync.threadResolved).toHaveBeenCalledWith(
        { installation: GitHubInstallation.of('42'), workspaceId: WORKSPACE },
        'https://github.com/acme/api/pull/7',
        null,
        thread,
      );
    });

    it('records nothing of a delivery through an installation that no workspace connected', async () => {
      const { service, sync } = hooks(
        {
          installation: '42',
          events: [CLOSED],
        },
        { connected: false },
      );

      await service.receive(DELIVERY);

      expect(sync.closed).not.toHaveBeenCalled();
    });

    it('records nothing where the delivery came through no installation', async () => {
      const { service, sync, connections } = hooks({
        installation: null,
        events: [CLOSED],
      });

      await service.receive(DELIVERY);

      expect(connections.connectedWorkspaceOf).not.toHaveBeenCalled();
      expect(sync.closed).not.toHaveBeenCalled();
    });

    it('leaves pull request activity to whoever reads it', async () => {
      const { service, connections, sync } = hooks({
        installation: '42',
        events: [MERGED],
      });

      await service.receive(DELIVERY);

      expect(connections.connectedWorkspaceOf).not.toHaveBeenCalled();
      expect(sync.closed).not.toHaveBeenCalled();
    });

    it('fails the delivery when attending goes wrong, so it is tried again', async () => {
      const { service, sync, logger } = hooks(
        {
          installation: '42',
          events: [CLOSED],
        },
        {
          closed: async () => {
            throw new Error('the outbox is down');
          },
        },
      );

      await expect(service.receive(DELIVERY)).rejects.toThrow(
        'the outbox is down',
      );
      expect(sync.closed).toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
    });

    it('attends to everything a delivery said before failing it for what went wrong', async () => {
      const snapshot = {
        url: PullRequestUrl.of('https://github.com/acme/api/pull/8'),
        repository: Repository.of('acme/api'),
        number: 8,
        title: 'Tidy the router',
        body: null,
        author: 'ada',
        authorIsBot: false,
        base: null,
        branch: null,
        size: null,
        openedAt: new Date('2026-09-21T08:00:00Z'),
        draft: false,
        markedReadyAt: null,
        markedDraftAt: null,
        state: 'open' as const,
        closedAt: null,
        updatedAt: new Date('2026-09-21T08:30:00Z'),
        gitHubId: null,
        mergeCommit: null,
      };
      const { service, sync } = hooks({
        installation: '42',
        events: [
          { kind: 'pull-request', snapshot },
          { kind: 'pull-request', snapshot: { ...snapshot, number: 9 } },
        ],
      });
      sync.updateDetails.mockRejectedValueOnce(new Error('Database went away'));

      await expect(service.receive(DELIVERY)).rejects.toThrow(
        'Database went away',
      );
      expect(sync.updateDetails).toHaveBeenCalledTimes(2);
    });
  });
});
