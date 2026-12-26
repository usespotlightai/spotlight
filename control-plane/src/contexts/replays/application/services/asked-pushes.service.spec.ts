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
import { describe, expect, it } from 'vitest';

const HEAD = 'a'.repeat(40);
const BASE = '0'.repeat(40);
const OLDER = 'b'.repeat(40);
// It merges the head into a base that moved since.
const MERGE = 'c'.repeat(40);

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
};

const standingOf = async (
  commit: string | null,
  {
    heads = HEADS,
    station = STATION_VIEW,
    pullRequest = 42,
    checked = true,
  }: {
    readonly heads?: PullRequestHeadsPort;
    readonly station?: StationView;
    readonly pullRequest?: number | null;
    readonly checked?: boolean;
  } = {},
) => {
  const checks = new InMemoryChecks([]);

  if (checked) {
    checks.stored.set('check_1', aCheck());
  }

  const push = await new AskedPushes(checks, heads, QUIET).of(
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
