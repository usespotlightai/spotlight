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
): PullRequest => {
  const first = PullRequest.fromWebhook(
    WORKSPACE,
    {
      url: urlOf(number),
      repository: REPOSITORY,
      number,
      title: `Change ${number}`,
      body: null,
      author: 'spotlight[bot]',
      authorIsBot: true,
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
};

const LATER = new Date('2026-11-20T00:10:00Z');
const RESET = new Date('2026-11-20T01:00:00Z');

const mergeabilityOver = (
  stored: readonly PullRequest[],
  answers: readonly (PullRequestMergeabilityDto | Error)[] = [MERGES],
  connected = true,
) => {
  const rows = new Map(stored.map((each) => [each.url.value, each]));
  const dispatched: DomainEvent[] = [];
  let now = NOW;
  const pullRequests = partial<PullRequestRepository>({
    openIn: async () =>
      [...rows.values()].filter((each) => each.state === 'open'),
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
      { inTransaction: (work) => work() },
      partial<ClockPort>({ now: () => now }),
      partial(logger),
    ),
    dispatched,
    github,
    rows,
    at: (when: Date) => {
      now = when;
    },
  };
};

const settled = (pullRequest: PullRequest, mergeable: boolean) => {
  const read = pullRequest.readMergeability(
    MergeabilityRead.of({
      state: 'open',
      mergeable,
      branch: pullRequest.branch,
      base: 'main',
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

    it('waits for the reset when GitHub’s allowance for background work is spent', async () => {
      const { service, github, rows, at } = mergeabilityOver(
        [recorded(17), recorded(18)],
        [new UpstreamLimitError('mergeability', RESET), MERGES],
      );

      await service.readDue();

      expect(github.mergeabilityOf).toHaveBeenCalledTimes(1);
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.at).toEqual(RESET);

      at(LATER);
      await service.readDue();
      expect(rows.get(urlOf(17).value)?.mergeabilityDue?.at).toEqual(RESET);
      expect(rows.get(urlOf(18).value)?.mergeable).toBe(true);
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

      await service.baseMoved(FROM, REPOSITORY);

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

      await service.baseMoved(FROM, REPOSITORY);
      await service.readDue();

      expect(dispatched).toEqual([
        expect.objectContaining({
          kind: 'pull-request.conflicted',
          pullRequest: urlOf(17),
        }),
      ]);
    });

    it('reads nothing again for an installation the workspace no longer has', async () => {
      const { service, rows } = mergeabilityOver(
        [settled(recorded(18), true)],
        [MERGES],
        false,
      );

      await service.baseMoved(FROM, REPOSITORY);

      expect(rows.get(urlOf(18).value)?.mergeabilityDue).toBeNull();
    });
  });
});
