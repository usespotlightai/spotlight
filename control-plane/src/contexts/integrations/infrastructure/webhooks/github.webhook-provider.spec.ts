import type { GitHubComment } from '@github/application/dto/github-comment.dto';
import type { PullRequestActivity } from '@github/application/dto/pull-request-activity.dto';
import type { GitHubWebhooksPort } from '@github/application/ports/github-webhooks.port';
import { unverified } from '@integrations/application/ports/webhook-provider.fake-spec';
import { UnplaceableHappeningError } from '@integrations/domain/exceptions/unplaceable-happening.error';
import { GitHubWebhookProvider } from '@integrations/infrastructure/webhooks/github.webhook-provider';
import { ThreadedGitHubMarkdown } from '@integrations/infrastructure/webhooks/threaded-github-markdown';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  PULL_REQUEST_MARK,
  REVIEW_MARK,
} from '@work/application/contracts/happenings.contract';
import { describe, expect, it, vi } from 'vitest';

// A busy machine can need long to start a thread.
const UNHURRIED = { withinMs: 30_000, workingMs: 30_000 };

const DELIVERED = { headers: {}, body: {}, raw: null };

const MERGED: PullRequestActivity = {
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
};

const OPENED: PullRequestActivity = {
  activity: 'opened',
  branch: 'fix-uploads',
  pullRequest: 'https://github.com/acme/api/pull/7',
  label: null,
  labelledWithOpening: false,
  details: {
    title: 'Retry uploads',
    body: 'They give up too soon.',
    author: 'octocat',
    authorAssociation: 'CONTRIBUTOR',
    draft: false,
    merged: false,
  },
  reviewComment: null,
  speaker: null,
  ignoredAsBot: false,
  sentByBot: false,
  checkSuite: null,
  failedChecks: [],
  baseChecks: null,
  closedAt: null,
};

const providerOver = (
  activity: readonly PullRequestActivity[],
  mention: GitHubComment | null = null,
) => {
  const order: string[] = [];
  const github = {
    verifies: vi.fn(() => true),
    idOf: vi.fn(() => 'd_1'),
    workspaceOf: vi.fn(async () => WorkspaceId.of('ws_1')),
    receive: vi.fn(async () => {
      order.push('receive');
    }),
    activityIn: vi.fn(async () => {
      order.push('activity');
      return activity;
    }),
  } satisfies GitHubWebhooksPort;

  const markdown = new ThreadedGitHubMarkdown(
    partial<LoggerPort>({ warn: vi.fn() }),
    UNHURRIED,
  );

  return {
    provider: new GitHubWebhookProvider(github, markdown, {
      mentionIn: async () => mention,
    }),
    github,
    markdown,
    order,
  };
};

const readOne = async (activity: PullRequestActivity) =>
  (await providerOver([activity]).provider.read(DELIVERED)).happenings[0];

describe('GitHubWebhookProvider', () => {
  it.each([
    ['a member', { outside: false, repositoryIsPrivate: false }, true],
    [
      'anyone on a private repository',
      { outside: true, repositoryIsPrivate: true },
      true,
    ],
    [
      'an outsider on a public repository',
      { outside: true, repositoryIsPrivate: false },
      undefined,
    ],
  ])(
    'says whether %s belongs to the repository',
    async (_who, who, belongs) => {
      const raised = await readOne({
        ...MERGED,
        activity: 'commented',
        reviewComment: {
          body: 'Look',
          path: null,
          from: null,
          to: null,
          id: null,
        },
        speaker: { login: 'maya', ...who },
      });

      expect(raised.message?.fromRepository).toBe(belongs);
    },
  );

  it('asks an agent first, and marks what else the same comment is as a repeat', async () => {
    const { provider } = providerOver([MERGED], {
      on: 'issue',
      url: 'https://github.com/acme/api/issues/3',
      repository: 'acme/api',
      title: 'Retries fail',
      description: 'Since noon.',
      body: 'ask Juno why',
      path: null,
      from: null,
      to: null,
      accountId: '42',
      byBot: false,
    });
    const { happenings } = await provider.read(DELIVERED);

    expect(
      happenings.map((each) => [each.happening, each.asksAgent?.role]),
    ).toEqual([
      ['github.agent.asked', 'asks'],
      ['github.pull_request.merged', 'repeats'],
      ['github.pull_request.merged', 'repeats'],
    ]);
    expect(happenings[0]).toMatchObject({
      message: { body: 'ask Juno why' },
      asksAgent: {
        gitHubAccount: '42',
        unnamed: 'oldest',
        repository: 'acme/api',
        marks: [
          {
            kind: 'github.thread',
            value: 'https://github.com/acme/api/issues/3',
            finds: true,
          },
        ],
        surroundings:
          'Issue: Retries fail\nhttps://github.com/acme/api/issues/3\n\nSince noon.',
      },
    });
  });

  it('reads a merged pull request by its branch and pull request', async () => {
    expect(await readOne(MERGED)).toEqual({
      happening: 'github.pull_request.merged',
      summary: 'The pull request was merged.',
      answers: false,
      state: 'raised',
      correlationKeys: {
        branch: 'spotlight/task_1',
        marks: [
          {
            kind: PULL_REQUEST_MARK,
            value: 'https://github.com/acme/api/pull/7',
          },
        ],
      },
      facts: {
        repository: 'acme/api',
        branch: 'spotlight/task_1',
        pull_request: 'https://github.com/acme/api/pull/7',
      },
      message: null,
      ourOwn: false,
      opens: null,
      closedPullRequest: MERGED.pullRequest,
      closedUnmerged: false,
    });
  });

  it('says a pull request it closes was closed without a merge', async () => {
    expect(
      await readOne({ ...MERGED, activity: 'closed-unmerged' }),
    ).toMatchObject({
      summary: 'The pull request was closed without being merged.',
      closedPullRequest: MERGED.pullRequest,
      closedUnmerged: true,
    });
  });

  it('says when a pull request closed, only of a close that says it', async () => {
    const closedAt = new Date('2026-09-29T12:00:00.000Z');

    expect(await readOne({ ...MERGED, closedAt })).toMatchObject({ closedAt });
    expect(await readOne(MERGED)).not.toHaveProperty('closedAt');
    expect(
      providerOver([]).provider.reconciledClose({
        pullRequest: 'https://github.com/acme/api/pull/7',
        merged: false,
        closedAt,
      })[0],
    ).toMatchObject({ closedAt });
  });

  it('says that a bot closed a pull request, only of a close that a bot sent', async () => {
    const closed = { ...MERGED, activity: 'closed-unmerged' } as const;

    expect(await readOne({ ...closed, sentByBot: true })).toMatchObject({
      closedUnmerged: true,
      closedByBot: true,
    });
    expect(await readOne(closed)).not.toHaveProperty('closedByBot');
  });

  it('names each kind of activity by its word', async () => {
    const words = await Promise.all(
      (
        [
          'merged',
          'closed-unmerged',
          'commented',
          'changes-requested',
          'checks-failed',
        ] as const
      ).map(
        async (activity) => (await readOne({ ...MERGED, activity })).happening,
      ),
    );

    expect(words).toEqual([
      'github.pull_request.merged',
      'github.pull_request.closed-unmerged',
      'github.pull_request.commented',
      'github.pull_request.changes-requested',
      'github.checks.failed',
    ]);
  });

  it('raises a conflict on the task of the pull request, apart from any delivery', () => {
    const [raised] = providerOver([]).provider.conflicted({
      pullRequest: 'https://github.com/acme/api/pull/18',
      branch: 'spotlight/fix-the-queue',
      base: 'main',
    });

    expect(raised).toMatchObject({
      happening: 'github.pull_request.conflicted',
      summary: 'The pull request conflicts with its base branch.',
      correlationKeys: {
        branch: 'spotlight/fix-the-queue',
        marks: [
          {
            kind: PULL_REQUEST_MARK,
            value: 'https://github.com/acme/api/pull/18',
          },
        ],
      },
      message: {
        body: 'The pull request conflicts with main. Rebase the branch on main and push it.',
        spotlightAuthored: true,
      },
      ourOwn: false,
      closedPullRequest: null,
    });
  });

  it('raises the failed checks GitHub stopped before any step ran and would not run again on the task of the pull request', () => {
    const [raised] = providerOver([]).provider.rerunRefused({
      pullRequest: 'https://github.com/acme/api/pull/18',
      branch: 'spotlight/fix-the-queue',
      checks: ['api / test'],
    });

    expect(raised).toEqual(
      expect.objectContaining({
        happening: 'github.checks.failed',
        answers: false,
        correlationKeys: {
          branch: 'spotlight/fix-the-queue',
          marks: [
            {
              kind: PULL_REQUEST_MARK,
              value: 'https://github.com/acme/api/pull/18',
            },
          ],
        },
        ourOwn: false,
      }),
    );
  });

  it('raises a merge whose webhook never came on the task and the reviews of the pull request', () => {
    const raised = providerOver([]).provider.reconciledClose({
      pullRequest: 'https://github.com/acme/api/pull/66',
      merged: true,
      closedAt: null,
    });

    expect(raised).toMatchObject([
      {
        happening: 'github.pull_request.merged',
        correlationKeys: {
          branch: null,
          marks: [
            {
              kind: PULL_REQUEST_MARK,
              value: 'https://github.com/acme/api/pull/66',
            },
          ],
        },
        ourOwn: false,
        closedPullRequest: 'https://github.com/acme/api/pull/66',
        closedUnmerged: false,
      },
      {
        happening: 'github.pull_request.merged',
        correlationKeys: {
          branch: null,
          marks: [
            {
              kind: REVIEW_MARK,
              value: 'https://github.com/acme/api/pull/66',
            },
          ],
        },
      },
    ]);
  });

  it('names one close the same, whether its webhook or Spotlight reports it, so work reacts to it once', async () => {
    const closedAt = new Date('2026-11-30T22:59:00Z');
    const pullRequest = 'https://github.com/acme/api/pull/7';
    const delivered = (
      await providerOver([{ ...MERGED, closedAt }]).provider.read(DELIVERED)
    ).happenings;
    const reconciled = providerOver([]).provider.reconciledClose({
      pullRequest,
      merged: true,
      closedAt,
    });

    expect(delivered.map((each) => each.occurrence)).toEqual([
      `pull-request-close\n${pullRequest}\n2026-11-30T22:59:00.000Z\nits-task`,
      `pull-request-close\n${pullRequest}\n2026-11-30T22:59:00.000Z\nits-review`,
    ]);
    expect(reconciled.map((each) => each.occurrence)).toEqual(
      delivered.map((each) => each.occurrence),
    );
  });

  it('names no close it does not know the time of, nor a review', async () => {
    const occurrencesOf = async (activity: PullRequestActivity) =>
      (await providerOver([activity]).provider.read(DELIVERED)).happenings.map(
        (each) => each.occurrence,
      );

    expect(await occurrencesOf(MERGED)).toEqual([undefined, undefined]);
    expect(
      await occurrencesOf({
        ...MERGED,
        activity: 'changes-requested',
        closedAt: null,
      }),
    ).not.toContainEqual(expect.any(String));
  });

  it('names one failure of a check suite the same whatever GitHub answers about it, and its next failure apart', async () => {
    const failing = (
      completedAt: string,
      log: string,
    ): PullRequestActivity => ({
      ...MERGED,
      activity: 'checks-failed',
      checkSuite: {
        id: 42,
        repository: 'acme/api',
        base: 'main',
        head: null,
        conclusion: 'failure',
        completedAt: new Date(completedAt),
      },
      failedChecks: [
        {
          name: 'api / test',
          step: 'Test',
          summary: null,
          log,
          tests: [],
          failures: [],
          tested: 'head',
          cause: 'code',
        },
      ],
    });
    const occurrencesOf = async (activity: PullRequestActivity) =>
      (await providerOver([activity]).provider.read(DELIVERED)).happenings.map(
        (each) => each.occurrence,
      );
    const first = await occurrencesOf(failing('2026-11-30T22:59:00Z', 'one'));

    expect(first).toEqual([
      'check-suite-failure\n42\n2026-11-30T22:59:00.000Z\nits-task',
      'check-suite-failure\n42\n2026-11-30T22:59:00.000Z\nits-review',
    ]);
    expect(await occurrencesOf(failing('2026-11-30T22:59:00Z', 'two'))).toEqual(
      first,
    );
    expect(
      await occurrencesOf(failing('2026-11-30T23:10:00Z', 'one')),
    ).not.toEqual(first);
  });

  it('says that GitHub could not start the workflow when it lists no check of the suite', async () => {
    const happened = await readOne({
      ...MERGED,
      activity: 'checks-failed',
      checkSuite: {
        id: 42,
        repository: 'acme/api',
        base: 'main',
        head: null,
        conclusion: 'startup_failure',
        completedAt: null,
      },
    });

    expect(happened.message?.body).toContain(
      'GitHub could not start the workflow.',
    );
  });

  it('raises a close without a merge whose webhook never came', () => {
    const [raised] = providerOver([]).provider.reconciledClose({
      pullRequest: 'https://github.com/acme/api/pull/66',
      merged: false,
      closedAt: null,
    });

    expect(raised).toMatchObject({
      happening: 'github.pull_request.closed-unmerged',
      closedUnmerged: true,
    });
  });

  it('names the checks that failed, with the failed step and the end of the log, and says what to do with a failure outside the change', async () => {
    expect(
      (
        await readOne({
          ...MERGED,
          activity: 'checks-failed',
          failedChecks: [
            {
              name: 'web / build',
              step: 'React Doctor',
              summary: null,
              log: 'src/routes/AgentChat.tsx:32\n##[error]Process completed with exit code 1.',
              tests: [],
              failures: [],
              tested: 'head',
              cause: 'code',
            },
            {
              name: 'gitleaks / secret scan',
              step: null,
              summary: null,
              log: null,
              tests: [],
              failures: [],
              tested: 'head',
              cause: 'code',
            },
          ],
        })
      ).message,
    ).toEqual({
      fromRepository: true,
      body: [
        'Failed: web / build, gitleaks / secret scan.',
        '**web / build** failed at the step "React Doctor". It ran on the head of this branch.',
        'The end of its log:',
        '```text\nsrc/routes/AgentChat.tsx:32\n##[error]Process completed with exit code 1.\n```',
        'If a failure is outside the change of this task, for example a flaky test, do not change code for it. Say that the failure is outside the change, name the failed test, and ask a person to re-run the checks.',
      ].join('\n\n'),
    });
  });

  it('names the failed tests of a check that ran on the merge, says the base is red, and asks to reproduce on the merge', async () => {
    const body =
      (
        await readOne({
          ...MERGED,
          activity: 'checks-failed',
          checkSuite: {
            id: 42,
            repository: 'acme/api',
            base: 'main',
            head: null,
            conclusion: 'failure',
            completedAt: null,
          },
          failedChecks: [
            {
              name: 'check',
              step: 'Test',
              summary: null,
              log: '##[error]Process completed with exit code 1.',
              tests: ['test/route-order.test.ts > registers routes'],
              failures: ['AssertionError: expected 100 to be 98'],
              tested: 'merge',
              cause: 'code',
            },
          ],
          baseChecks: {
            branch: 'main',
            commit: 'def4567890',
            state: 'failing',
            failed: ['check'],
          },
        })
      ).message?.body ?? '';

    expect(body).toContain(
      'Failed tests:\n- test/route-order.test.ts > registers routes',
    );
    expect(body).toContain('AssertionError: expected 100 to be 98');
    expect(body).toContain('`main` itself is red');
    expect(body).toContain('git merge --no-edit origin/main');
  });

  it('carries the review comment, where it is, and the pull request it is on', async () => {
    expect(
      (
        await readOne({
          ...MERGED,
          activity: 'commented',
          reviewComment: {
            body: 'Extract this.',
            path: 'compose.yml',
            from: 10,
            to: 14,
            id: 'PRRC_1',
          },
        })
      ).message,
    ).toEqual({
      body: 'Extract this.',
      path: 'compose.yml',
      from: 10,
      to: 14,
      reviewComment: 'PRRC_1',
      pullRequest: MERGED.pullRequest,
    });
  });

  it('carries a review comment written in HTML as markdown', async () => {
    expect(
      (
        await readOne({
          ...MERGED,
          activity: 'commented',
          reviewComment: {
            body: '<!-- bot -->\n<details><summary>Coverage</summary><p>Down by <b>2%</b>.</p></details>',
            path: null,
            from: null,
            to: null,
            id: 'IC_2',
          },
        })
      ).message,
    ).toMatchObject({ body: '**Coverage**\n\nDown by **2%**.' });
  });

  it('says that a review requests changes, before what the review says', async () => {
    expect(
      (
        await readOne({
          ...MERGED,
          activity: 'changes-requested',
          reviewComment: {
            body: 'Accept empty filters.',
            path: null,
            from: null,
            to: null,
            id: 'PRR_1',
          },
        })
      ).message,
    ).toMatchObject({
      body: 'Changes were requested on the pull request.\n\nAccept empty filters.',
    });
  });

  it('reads activity known only by its pull request or only by its branch', async () => {
    expect(
      (await readOne({ ...MERGED, branch: null })).correlationKeys,
    ).toMatchObject({ branch: null, marks: [{ kind: PULL_REQUEST_MARK }] });
    expect(
      (await readOne({ ...MERGED, pullRequest: null })).correlationKeys,
    ).toEqual({
      branch: 'spotlight/task_1',
      marks: [],
    });
  });

  it('marks what a bot did as Spotlight’s own', async () => {
    expect(
      await readOne({ ...MERGED, activity: 'commented', ignoredAsBot: true }),
    ).toMatchObject({ ourOwn: true });
  });

  it('fails on activity it should have understood and could not', async () => {
    await expect(
      providerOver([
        { ...MERGED, branch: null, pullRequest: null },
      ]).provider.read(DELIVERED),
    ).rejects.toThrow(UnplaceableHappeningError);
  });

  it('requests a review of a pull request opened, found by the review it wants', async () => {
    expect(await readOne(OPENED)).toEqual({
      happening: 'github.pull_request.opened',
      summary: 'A pull request was opened for review.',
      answers: false,
      state: 'raised',
      correlationKeys: {
        branch: null,
        marks: [
          { kind: REVIEW_MARK, value: 'https://github.com/acme/api/pull/7' },
        ],
      },
      facts: {
        repository: 'acme/api',
        branch: 'fix-uploads',
        pull_request: 'https://github.com/acme/api/pull/7',
        author: 'octocat',
      },
      message: null,
      ourOwn: false,
      opens: {
        lineRole: 'review',
        station: null,
        title: 'Retry uploads',
        description:
          'Review https://github.com/acme/api/pull/7\n\nThey give up too soon.',
        assignEmail: null,
        marks: [
          { kind: REVIEW_MARK, value: 'https://github.com/acme/api/pull/7' },
        ],
        review: {
          trigger: 'opened',
          label: null,
          pullRequest: 'https://github.com/acme/api/pull/7',
          author: 'octocat',
          outside: true,
          draft: false,
          branch: 'fix-uploads',
        },
      },
    });
  });

  it('describes the review in markdown where the pull request body is HTML', async () => {
    const reviewRequest = await readOne({
      ...OPENED,
      details: {
        title: 'Retry uploads',
        author: 'octocat',
        authorAssociation: 'CONTRIBUTOR',
        draft: false,
        merged: false,
        body: '<details><summary>Release notes</summary><p>Faster <em>retries</em>.</p></details>',
      },
    });

    expect(reviewRequest.opens?.description).toBe(
      'Review https://github.com/acme/api/pull/7\n\n**Release notes**\n\nFaster _retries_.',
    );
  });

  it('requests a review of a pull request labelled, with its label', async () => {
    const reviewRequest = await readOne({
      ...OPENED,
      activity: 'labelled',
      label: 'spotlight',
    });

    expect(reviewRequest).toMatchObject({
      happening: 'github.pull_request.labelled',
      correlationKeys: {
        marks: [
          { kind: REVIEW_MARK, value: 'https://github.com/acme/api/pull/7' },
        ],
      },
      opens: {
        lineRole: 'review',
        review: { trigger: 'labelled', label: 'spotlight' },
      },
    });
  });

  it('gives a label that came with the opening one occurrence, so that it asks for one review', async () => {
    const atOpening = await readOne({
      ...OPENED,
      activity: 'labelled',
      label: 'spotlight',
      labelledWithOpening: true,
    });
    const later = await readOne({
      ...OPENED,
      activity: 'labelled',
      label: 'spotlight',
    });

    expect(atOpening.occurrence).toBe(
      'pull-request-opening-label\nhttps://github.com/acme/api/pull/7\nspotlight',
    );
    expect(later).not.toHaveProperty('occurrence');
  });

  it('says whether the pull request a review is requested of is already merged', async () => {
    const reviewRequest = await readOne({
      ...OPENED,
      activity: 'labelled',
      label: 'spotlight',
      details: {
        title: 'Retry uploads',
        body: null,
        author: 'octocat',
        authorAssociation: 'MEMBER',
        draft: false,
        merged: true,
      },
    });

    expect(reviewRequest.opens?.review?.merged).toBe(true);
  });

  it('says a bot added the label of a review request, and says nothing where a person did', async () => {
    const labelled = {
      ...OPENED,
      activity: 'labelled',
      label: 'spotlight',
    } as const;

    expect(
      (await readOne({ ...labelled, sentByBot: true })).opens?.review?.byBot,
    ).toBe(true);
    expect((await readOne(labelled)).opens?.review).not.toHaveProperty('byBot');
  });

  it('reads nothing from a label GitHub did not name', async () => {
    expect(
      await providerOver([
        { ...OPENED, activity: 'labelled', label: null },
      ]).provider.read(DELIVERED),
    ).toEqual({ happenings: [], unread: 0, unanswered: [] });
  });

  it('reads a comment naming somebody as a comment and as a mention', async () => {
    const read = (
      await providerOver([
        {
          ...OPENED,
          activity: 'commented',
          reviewComment: {
            body: '@spotlight have a look',
            path: null,
            from: null,
            to: null,
            id: 'IC_1',
          },
        },
      ]).provider.read(DELIVERED)
    ).happenings;

    expect(read.map((each) => each.happening)).toEqual([
      'github.pull_request.commented',
      'github.pull_request.commented',
      'github.pull_request.mentioned',
    ]);
    expect(read[2]).toMatchObject({
      answers: true,
      message: { body: '@spotlight have a look' },
      opens: { review: { trigger: 'mentioned' } },
    });
  });

  it('finds no mention in a comment naming nobody', async () => {
    const read = (
      await providerOver([
        {
          ...OPENED,
          activity: 'commented',
          reviewComment: {
            body: 'Looks good',
            path: null,
            from: null,
            to: null,
            id: null,
          },
        },
      ]).provider.read(DELIVERED)
    ).happenings;

    expect(read.map((each) => each.happening)).toEqual([
      'github.pull_request.commented',
      'github.pull_request.commented',
    ]);
  });

  it('tells the task reviewing a pull request what happened to it, apart from the task that opened it', async () => {
    const read = (await providerOver([MERGED]).provider.read(DELIVERED))
      .happenings;

    expect(read.map((each) => each.correlationKeys)).toEqual([
      {
        branch: 'spotlight/task_1',
        marks: [
          {
            kind: PULL_REQUEST_MARK,
            value: 'https://github.com/acme/api/pull/7',
          },
        ],
      },
      {
        branch: null,
        marks: [
          { kind: REVIEW_MARK, value: 'https://github.com/acme/api/pull/7' },
        ],
      },
    ]);
    expect(read[1]?.happening).toBe('github.pull_request.merged');
  });

  it('rejects a pull request opened that it cannot name', async () => {
    await expect(
      providerOver([{ ...OPENED, pullRequest: null }]).provider.read(DELIVERED),
    ).rejects.toThrow(UnplaceableHappeningError);
  });

  it('says nothing where GitHub reported no activity', async () => {
    expect(await providerOver([]).provider.read(DELIVERED)).toEqual({
      happenings: [],
      unread: 0,
      unanswered: [],
    });
  });

  it('hands GitHub the delivery as a step of its own, apart from reading it', async () => {
    const { provider, github, order } = providerOver([MERGED]);

    await provider.received(DELIVERED);
    await provider.read(DELIVERED);

    expect(github.receive).toHaveBeenCalledWith(DELIVERED);
    expect(order).toEqual(['receive', 'activity']);
  });

  it('leaves verifying, naming and routing the delivery to GitHub', async () => {
    const { provider, github } = providerOver([]);

    const delivery = unverified(DELIVERED);

    expect(await provider.verifies(delivery)).toBe(true);
    expect(provider.delivery(DELIVERED)).toBe('d_1');
    expect(await provider.routes(DELIVERED)).toEqual(WorkspaceId.of('ws_1'));
    expect(github.verifies).toHaveBeenCalledWith(delivery);
    expect(github.idOf).toHaveBeenCalledWith(DELIVERED);
    expect(github.workspaceOf).toHaveBeenCalledWith(DELIVERED);
  });

  it('converts a text once, however many labels a pull request opened with', async () => {
    const body = '<p>Faster <em>retries</em>.</p>';
    const details = OPENED.details && { ...OPENED.details, body };
    const { provider, markdown } = providerOver([
      { ...OPENED, details },
      { ...OPENED, details, activity: 'labelled', label: 'spotlight' },
      { ...OPENED, details, activity: 'labelled', label: 'uploads' },
    ]);
    const read = vi.spyOn(markdown, 'read');

    const { happenings } = await provider.read(DELIVERED);

    expect(happenings.map((each) => each.opens?.description)).toEqual(
      Array.from(
        { length: 3 },
        () => 'Review https://github.com/acme/api/pull/7\n\nFaster _retries_.',
      ),
    );
    expect(read.mock.calls.filter(([text]) => text === body)).toHaveLength(1);
  });

  it('says what a converted text was as it was written, and nothing of another', async () => {
    const reviewComment = {
      path: null,
      from: null,
      to: null,
      id: 'IC_2',
    };
    const activity = {
      ...MERGED,
      activity: 'commented' as const,
      details: OPENED.details && {
        ...OPENED.details,
        body: '<p>Faster <em>retries</em>.</p>',
      },
    };
    const [commented, , mentioned] = (
      await providerOver([
        {
          ...activity,
          reviewComment: { ...reviewComment, body: '@spotlight <b>look</b>' },
        },
      ]).provider.read(DELIVERED)
    ).happenings;

    expect(commented.written).toEqual({
      message: '@spotlight <b>look</b>',
      description: null,
    });
    expect(mentioned.written).toEqual({
      message: '@spotlight <b>look</b>',
      description:
        'Review https://github.com/acme/api/pull/7\n\n<p>Faster <em>retries</em>.</p>',
    });
    expect(
      await readOne({
        ...activity,
        reviewComment: { ...reviewComment, body: 'Look' },
      }),
    ).not.toHaveProperty('written');
  });

  it('asks for a review with the text as written where it cannot be converted', async () => {
    const reviewRequest = await readOne({
      ...OPENED,
      details: OPENED.details && {
        ...OPENED.details,
        body: 'See <table></table> there',
      },
    });

    expect(reviewRequest.opens?.description).toBe(
      'Review https://github.com/acme/api/pull/7\n\nSee <table></table> there',
    );
  });

  it.each([
    ['converted', '<b>Done</b>'],
    ['left as written', 'Done <table></table>'],
  ])(
    'finds no mention in a hidden comment of a text that is %s',
    async (_, shown) => {
      const { happenings } = await providerOver([
        {
          ...OPENED,
          activity: 'commented',
          reviewComment: {
            body: `${shown} <!-- for @spotlight -->`,
            path: null,
            from: null,
            to: null,
            id: 'IC_3',
          },
        },
      ]).provider.read(DELIVERED);

      expect(happenings.map((each) => each.happening)).toEqual([
        'github.pull_request.commented',
        'github.pull_request.commented',
      ]);
    },
  );
});
