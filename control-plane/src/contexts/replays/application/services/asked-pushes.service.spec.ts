import type { StationView } from '@replays/application/ports/lines.port';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import { AskedPushes } from '@replays/application/services/asked-pushes.service';
import {
  InMemoryChecks,
  QUIET,
  STATION_VIEW,
} from '@replays/application/services/replays.fake-spec';
import { aCheck } from '@replays/domain/replays.fake-spec';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { describe, expect, it } from 'vitest';

const HEAD = 'a'.repeat(40);
const BASE = '0'.repeat(40);
const OLDER = 'b'.repeat(40);
// It merges the head into a base that moved since.
const MERGE = 'c'.repeat(40);

// The last commit of the base branch.
const TIP = 'd'.repeat(40);

const HEADS: PullRequestHeadsPort = {
  headOf: async (workspaceId, { repository, number }) => {
    if (
      !workspaceId.equals(STATION_VIEW.workspaceId) ||
      repository.value !== 'acme/platform' ||
      number !== 42
    ) {
      throw new Error('no such pull request');
    }

    return { commit: HEAD, merged: null };
  },
  lastSharedBy: async (_workspace, repository, head, commit) => {
    if (repository.value !== 'acme/platform' || head !== HEAD) {
      throw new Error('no such commits');
    }

    return commit === MERGE ? HEAD : BASE;
  },
  isOnBaseOrDefault: async (workspaceId, { repository, number }, commit) => {
    if (
      !workspaceId.equals(STATION_VIEW.workspaceId) ||
      repository.value !== 'acme/platform' ||
      number !== 42
    ) {
      throw new Error('no such pull request');
    }

    return commit === TIP;
  },
};

const standingOf = async (
  commit: string | null,
  {
    heads = HEADS,
    station = STATION_VIEW,
    pullRequest = 42,
    checked = true,
    clock = { sleep: () => new Promise<void>(() => {}) },
  }: {
    readonly heads?: PullRequestHeadsPort;
    readonly station?: StationView;
    readonly pullRequest?: number | null;
    readonly checked?: boolean;
    readonly clock?: Pick<ClockPort, 'sleep'>;
  } = {},
) => {
  const checks = new InMemoryChecks([]);

  if (checked) {
    checks.stored.set('check_1', aCheck());
  }

  const push = await new AskedPushes(checks, heads, clock, QUIET).of(
    station,
    PlannedRef.of({ commit, pullRequest }),
  );

  return push.standing;
};

describe('AskedPushes', () => {
  it('compares the commit with the head of its pull request, in the repository of the line', async () => {
    expect(await standingOf(HEAD)).toBe('newest');
    expect(await standingOf(OLDER)).toBe('older');
    expect(await standingOf(MERGE)).toBe('unknown');
  });

  it('takes a commit of the base branch for no push of the pull request, and asks for that only of one that looks older', async () => {
    const silent: PullRequestHeadsPort = {
      ...HEADS,
      isOnBaseOrDefault: async () => {
        throw new Error('not reachable');
      },
    };

    expect(await standingOf(TIP)).toBe('unknown');
    expect(await standingOf(OLDER, { heads: silent })).toBe('unknown');
    expect(await standingOf(HEAD, { heads: silent })).toBe('newest');
  });

  it('goes on after five seconds, whichever answer is missing', async () => {
    const never = () => new Promise<never>(() => {});
    const waited: number[] = [];
    const clock = {
      sleep: async (ms: number) => {
        waited.push(ms);
        await new Promise((resolve) => setTimeout(resolve, 20));
      },
    };

    for (const heads of [
      { ...HEADS, headOf: never },
      { ...HEADS, lastSharedBy: never },
      { ...HEADS, isOnBaseOrDefault: never },
    ]) {
      expect(await standingOf(OLDER, { heads, clock })).toBe('unknown');
    }
    expect(waited).toEqual([5000, 5000, 5000]);
  });

  it('cannot tell without a commit, without a repository, or when GitHub does not answer', async () => {
    const silent: PullRequestHeadsPort = { ...HEADS, headOf: async () => null };
    const failing: PullRequestHeadsPort = {
      ...HEADS,
      lastSharedBy: async () => {
        throw new Error('not reachable');
      },
    };

    expect(await standingOf(null)).toBe('unknown');
    expect(
      await standingOf(HEAD, { station: { ...STATION_VIEW, source: null } }),
    ).toBe('unknown');
    expect(await standingOf(HEAD, { heads: silent })).toBe('unknown');
    expect(await standingOf(OLDER, { heads: failing })).toBe('unknown');
  });

  it('asks about the first push of a pull request that is checked too, and about no check without one', async () => {
    const unasked: PullRequestHeadsPort = {
      ...HEADS,
      headOf: async () => {
        throw new Error('was asked');
      },
    };

    expect(await standingOf(OLDER, { checked: false })).toBe('older');
    expect(await standingOf(OLDER, { heads: unasked, checked: false })).toBe(
      'unknown',
    );
    expect(await standingOf(OLDER, { heads: unasked, pullRequest: null })).toBe(
      'newest',
    );
  });
});
