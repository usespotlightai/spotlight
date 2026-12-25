import type {
  PullRequestMergeabilityDto,
  PullRequestPort,
} from '@github/application/ports/pull-request.port';
import { PullRequestMergeability } from '@github/application/services/pull-request-mergeability.service';
import { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { GitHubInstallation } from '@github/domain/value-objects/github-installation.vo';
import { MergeabilityRead } from '@github/domain/value-objects/mergeability-read.vo';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const INSTALLATION = GitHubInstallation.of('42');
const FROM = { installation: INSTALLATION, workspaceId: WORKSPACE };
const REPOSITORY = Repository.of('acme/api');
const NOW = new Date('2026-11-20T00:00:00Z');

const urlOf = (number: number) =>
  PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`);

const recorded = (
  number: number,
  state: 'open' | 'merged' = 'open',
  repository: Repository = REPOSITORY,
): PullRequest => {
  const first = PullRequest.fromWebhook(
    WORKSPACE,
    {
      url: PullRequestUrl.of(
        `https://github.com/${repository.value}/pull/${number}`,
      ),
      repository,
      number,
      title: `Change ${number}`,
      body: null,
      author: 'spotlight[bot]',
      authorIsBot: true,
      base: null,
      branch: `spotlight/task_${number}`,
      size: null,
      openedAt: new Date('2026-11-19T08:00:00Z'),
      draft: false,
      markedReadyAt: null,
      markedDraftAt: null,
      state,
      closedAt: state === 'open' ? null : new Date('2026-11-19T09:00:00Z'),
      updatedAt: null,
      gitHubId: null,
      mergeCommit: null,
    },
    NOW,
  );

  if (!first) {
    throw new Error('Expected a pull request');
  }

  first.pullEvents();

  return first;
};

const MERGES: PullRequestMergeabilityDto = {
  state: 'open',
  mergeable: true,
  branch: 'spotlight/task_18',
  base: 'main',
  head: 'h1',
};

const LATER = new Date('2026-11-20T00:10:00Z');
const RESET = new Date('2026-11-20T01:00:00Z');

const mergeabilityOver = (
  stored: readonly PullRequest[],
  answers: readonly (PullRequestMergeabilityDto | Error)[] = [MERGES],
  connected = true,
  moved: () => Promise<boolean | null> = async () => false,
) => {
  const rows = new Map(stored.map((each) => [each.url.value, each]));
  const dispatched: DomainEvent[] = [];
  let now = NOW;
  const pullRequests = partial<PullRequestRepository>({
    openInto: async (
      _: WorkspaceId,
      __: Repository,
      branch: string,
      defaultBranch: string | null,
    ) =>
      [...rows.values()].filter(
        (each) =>
          each.state === 'open' && (each.base ?? defaultBranch) === branch,
      ),
    withMergeabilityDueBy: async (by: Date, max: number) =>
      [...rows.values()]
        .filter(
          (each) =>
            each.state === 'open' && each.mergeabilityDue?.isDueBy(by) === true,
        )
        .slice(0, max),
    lockedAt: async (_: WorkspaceId, url: PullRequestUrl) =>
      rows.get(url.value) ?? null,
    save: async (saved: PullRequest) => {
      dispatched.push(...saved.pullEvents());
      rows.set(saved.url.value, saved);
    },
  });
  const connections = partial<GitHubConnectionRepository>({
    connectedWorkspaceOf: async () => (connected ? WORKSPACE : null),
  });
  let asked = 0;
  const github = {
    mergeabilityOf: vi.fn<PullRequestPort['mergeabilityOf']>(async () => {
      const answer = answers[Math.min(asked++, answers.length - 1)] ?? MERGES;

      if (answer instanceof Error) {
        throw answer;
      }

      return answer;
    }),
  };
  const pushes = { movedUnder: vi.fn(moved) };
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  return {
    service: new PullRequestMergeability(
      pullRequests,
      connections,
      github,
      pushes,
      { inTransaction: (work) => work() },
      partial<ClockPort>({ now: () => now }),
      partial(logger),
    ),
    dispatched,
    github,
    pushes,
    logger,
    rows,
    at: (when: Date) => {
      now = when;
    },
  };
};

const settled = (
  pullRequest: PullRequest,
  mergeable: boolean,
  base = 'main',
) => {
  const read = pullRequest.readMergeability(
    MergeabilityRead.of({
      state: 'open',
      mergeable,
      branch: pullRequest.branch,
      base,
    }),
    NOW,
  );

  read.pullEvents();

  return read;
};

describe('PullRequestMergeability', () => {
  describe('a pull request that opens', () => {
    it('says a pull request born conflicting conflicts, with the base GitHub names', async () => {
      const { service, dispatched, github } = mergeabilityOver(
        [recorded(18)],
        [{ ...MERGES, mergeable: false }],
      );

      await service.readDue();

      expect(github.mergeabilityOf).toHaveBeenCalledWith({
        workspaceId: WORKSPACE,
        repository: REPOSITORY,
        number: 18,
      });
      expect(dispatched).toEqual([
        expect.objectContaining({
          kind: 'pull-request.conflicted',
          pullRequest: urlOf(18),
          branch: 'spotlight/task_18',
          base: 'main',
        }),
      ]);
    });

    it('reads it once, and says it once while it keeps conflicting', async () => {
      const { service, dispatched, github } = mergeabilityOver(
        [recorded(18)],
        [{ ...MERGES, mergeable: false }],
      );

      await service.readDue();
      await service.readDue();

      expect(github.mergeabilityOf).toHaveBeenCalledTimes(1);
      expect(dispatched.map((each) => each.kind)).toEqual([
        'pull-request.conflicted',
      ]);
    });

    it('reads it again later while GitHub still computes it', async () => {
      const { service, dispatched, github, at } = mergeabilityOver(
        [recorded(18)],
        [
          { ...MERGES, mergeable: null },
          { ...MERGES, mergeable: false },
        ],
      );

      await service.readDue();
      await service.readDue();
      expect(github.mergeabilityOf).toHaveBeenCalledTimes(1);

      at(LATER);
      await service.readDue();

      expect(dispatched.map((each) => each.kind)).toEqual([
        'pull-request.conflicted',
      ]);
    });

    it('holds the pull requests of an installation whose allowance for background work is spent until it resets, asking GitHub no more', async () => {
      const { service, github, rows, at } = mergeabilityOver(
        [recorded(17), recorded(18)],
        [new UpstreamLimitError('mergeability', RESET), MERGES],
      );

      await service.readDue();

      expect(github.mergeabilityOf).toHaveBeenCalledTimes(1);
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.at).toEqual(RESET);
      expect(rows.get(urlOf(18).value)?.mergeabilityDue?.at).toEqual(RESET);

      at(LATER);
      await service.readDue();
      expect(github.mergeabilityOf).toHaveBeenCalledTimes(1);

      at(RESET);
      await service.readDue();
      expect(rows.get(urlOf(17).value)?.mergeable).toBe(true);
      expect(rows.get(urlOf(18).value)?.mergeable).toBe(true);
    });

    it('reads another installation’s pull requests in the same pass while one installation’s allowance is spent', async () => {
      const other = recorded(5, 'open', Repository.of('globex/web'));
      const { service, github, rows } = mergeabilityOver(
        [recorded(17), recorded(18), other],
        [new UpstreamLimitError('mergeability', RESET), MERGES],
      );

      await service.readDue();

      expect(github.mergeabilityOf).toHaveBeenCalledTimes(2);
      expect(rows.get(other.url.value)?.mergeable).toBe(true);
      expect(rows.get(urlOf(18).value)?.mergeabilityDue?.at).toEqual(RESET);
    });

    it('reads every due pull request a busy base marked within one pass, beyond a single batch', async () => {
      const many = Array.from({ length: 45 }, (_, at) => recorded(100 + at));
      const { service, github, rows } = mergeabilityOver(many);

      expect(await service.readDue()).toBe(45);

      expect(github.mergeabilityOf).toHaveBeenCalledTimes(45);
      expect(
        [...rows.values()].every((each) => each.mergeabilityDue === null),
      ).toBe(true);
    });

    it('drops an answer to an ask a push made stale, and reads the push', async () => {
      const { service, dispatched, github, rows } = mergeabilityOver(
        [recorded(18)],
        [{ ...MERGES, mergeable: false }, MERGES],
      );
      github.mergeabilityOf.mockImplementationOnce(async () => {
        const pushed = rows.get(urlOf(18).value);

        if (pushed) {
          rows.set(pushed.url.value, pushed.baseMoved(LATER));
        }

        return { ...MERGES, mergeable: false };
      });

      await service.readDue();

      expect(dispatched).toEqual([]);
      expect(rows.get(urlOf(18).value)?.mergeable).toBeNull();
      expect(rows.get(urlOf(18).value)?.mergeabilityDue?.at).toEqual(LATER);
    });

    it('says so when GitHub never answered within the reads, and reads it again when its base moves', async () => {
      const { service, logger, rows, at } = mergeabilityOver(
        [recorded(18)],
        [{ ...MERGES, mergeable: null }],
      );
      let when = NOW;

      for (let read = 0; read < 8; read += 1) {
        at(when);
        await service.readDue();
        when = new Date(when.getTime() + 60 * 60_000);
      }

      expect(rows.get(urlOf(18).value)?.mergeabilityDue).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ pullRequest: urlOf(18).value, reads: 8 }),
        expect.stringContaining('read again when its head or base moves'),
      );

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');
      expect(rows.get(urlOf(18).value)?.mergeabilityDue?.unknownReads).toBe(0);
    });

    it('reads the rest when reading one fails, and reads that one again later', async () => {
      const { service, github, rows } = mergeabilityOver(
        [recorded(17), recorded(18)],
        [new Error('Not Found'), { ...MERGES, mergeable: false }],
      );

      await service.readDue();

      expect(github.mergeabilityOf).toHaveBeenCalledTimes(2);
      expect(rows.get(urlOf(18).value)?.mergeable).toBe(false);
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.unknownReads).toBe(1);
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.isDueBy(NOW)).toBe(
        false,
      );
    });

    it('reads the rest, and that one again later, also when reading one fails with an error that has no text', async () => {
      const { service, github, rows } = mergeabilityOver([
        recorded(17),
        recorded(18),
      ]);
      github.mergeabilityOf.mockRejectedValueOnce(Object.create(null));

      await service.readDue();

      expect(github.mergeabilityOf).toHaveBeenCalledTimes(2);
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.unknownReads).toBe(1);
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.isDueBy(NOW)).toBe(
        false,
      );
    });

    it('reads nothing for a pull request recorded already merged', async () => {
      const { service, github } = mergeabilityOver([recorded(16, 'merged')]);

      await service.readDue();

      expect(github.mergeabilityOf).not.toHaveBeenCalled();
    });

    it('leaves a pull request GitHub says is no longer open', async () => {
      const { service, dispatched, rows } = mergeabilityOver(
        [recorded(18)],
        [{ ...MERGES, state: 'merged', mergeable: null }],
      );

      await service.readDue();

      expect(dispatched).toEqual([]);
      expect(rows.get(urlOf(18).value)?.mergeabilityDue).toBeNull();
    });
  });

  describe('when the default branch moves', () => {
    it('reads each open pull request again, asking GitHub only on the next pass', async () => {
      const { service, github, rows } = mergeabilityOver([
        settled(recorded(17), true),
        settled(recorded(18), false),
        recorded(16, 'merged'),
      ]);

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');

      expect(github.mergeabilityOf).not.toHaveBeenCalled();
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.isDueBy(NOW)).toBe(
        true,
      );
      expect(rows.get(urlOf(18).value)?.mergeable).toBe(false);
      expect(rows.get(urlOf(16).value)?.mergeabilityDue).toBeNull();
    });

    it('says a pull request the move made conflict conflicts, and one that already did not again', async () => {
      const { service, dispatched } = mergeabilityOver(
        [settled(recorded(17), true), settled(recorded(18), false)],
        [{ ...MERGES, mergeable: false }],
      );

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');
      await service.readDue();

      expect(dispatched).toEqual([
        expect.objectContaining({
          kind: 'pull-request.conflicted',
          pullRequest: urlOf(17),
        }),
      ]);
    });

    it('reads again only the pull requests that merge into the pushed branch, stacked ones too', async () => {
      const { service, rows } = mergeabilityOver([
        settled(recorded(17), true),
        settled(recorded(18), true, 'spotlight/task_17'),
        recorded(19),
      ]);

      await service.baseMoved(FROM, REPOSITORY, 'spotlight/task_17', 'main');

      expect(rows.get(urlOf(17).value)?.mergeabilityDue).toBeNull();
      expect(rows.get(urlOf(18).value)?.mergeabilityDue?.isDueBy(NOW)).toBe(
        true,
      );

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');

      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.isDueBy(NOW)).toBe(
        true,
      );
      // Never read yet, so taken to merge into the default branch.
      expect(rows.get(urlOf(19).value)?.mergeabilityDue?.isDueBy(NOW)).toBe(
        true,
      );
    });

    it('says the base moved under the head when commit order says so, whatever was read before', async () => {
      const { service, dispatched, pushes } = mergeabilityOver(
        [recorded(18)],
        [{ ...MERGES, mergeable: false }],
        true,
        async () => true,
      );

      await service.readDue();

      expect(pushes.movedUnder).toHaveBeenCalledWith(
        {
          workspaceId: WORKSPACE,
          repository: REPOSITORY,
          branch: 'spotlight/task_18',
          base: 'main',
        },
        'h1',
      );
      expect(dispatched).toEqual([
        expect.objectContaining({
          kind: 'pull-request.conflicted',
          baseMoved: true,
        }),
      ]);
    });

    it('says the head conflicted as pushed when commit order says the base took no work under it', async () => {
      const { service, dispatched } = mergeabilityOver(
        [settled(recorded(18), true)],
        [{ ...MERGES, mergeable: false }],
        true,
        async () => false,
      );

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');
      await service.readDue();

      expect(dispatched).toEqual([
        expect.objectContaining({
          kind: 'pull-request.conflicted',
          baseMoved: false,
        }),
      ]);
    });

    it.each([
      ['does not reach the push yet', async () => null],
      [
        'cannot be read',
        async () => {
          throw new Error('Not Found');
        },
      ],
    ])(
      'waits a few reads when GitHub’s push activity %s, then says the head conflicted as pushed',
      async (_, moved) => {
        const { service, dispatched, pushes, at } = mergeabilityOver(
          [settled(recorded(18), true)],
          [{ ...MERGES, mergeable: false }],
          true,
          moved,
        );
        let when = NOW;

        await service.baseMoved(FROM, REPOSITORY, 'main', 'main');

        for (let read = 0; read < 3; read += 1) {
          at(when);
          await service.readDue();
          expect(dispatched).toEqual([]);
          when = new Date(when.getTime() + 60 * 60_000);
        }

        at(when);
        await service.readDue();

        expect(pushes.movedUnder).toHaveBeenCalledTimes(4);
        expect(dispatched).toEqual([
          expect.objectContaining({
            kind: 'pull-request.conflicted',
            baseMoved: false,
          }),
        ]);
      },
    );

    it('says the base moved once GitHub’s push activity catches up', async () => {
      const answers = [null, true];
      const { service, dispatched, at } = mergeabilityOver(
        [settled(recorded(18), true)],
        [{ ...MERGES, mergeable: false }],
        true,
        async () => answers.shift() ?? null,
      );

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');
      await service.readDue();
      at(new Date(NOW.getTime() + 60 * 60_000));
      await service.readDue();

      expect(dispatched).toEqual([
        expect.objectContaining({
          kind: 'pull-request.conflicted',
          baseMoved: true,
        }),
      ]);
    });

    it('asks commit order nothing when the read raises no conflict', async () => {
      const { service, pushes } = mergeabilityOver(
        [settled(recorded(17), true), settled(recorded(18), false)],
        [MERGES, { ...MERGES, mergeable: false }],
      );

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');
      await service.readDue();

      expect(pushes.movedUnder).not.toHaveBeenCalled();
    });

    it('reads nothing again for an installation the workspace no longer has', async () => {
      const { service, rows } = mergeabilityOver(
        [settled(recorded(18), true)],
        [MERGES],
        false,
      );

      await service.baseMoved(FROM, REPOSITORY, 'main', 'main');

      expect(rows.get(urlOf(18).value)?.mergeabilityDue).toBeNull();
    });
  });
});
