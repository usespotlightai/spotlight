import type {
  ConfigPullRequestStatus,
  ConfigRepositoryPort,
} from '@replays/application/ports/config-repository.port';
import { QUIET } from '@replays/application/services/replays.fake-spec';
import type {
  CanaryStart,
  StartCanary,
} from '@replays/application/services/start-canary.service';
import { StartProposedCanaries } from '@replays/application/services/start-proposed-canaries.service';
import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { BY, later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const BASED_ON = StationFingerprint.of('d'.repeat(64));

const OPENED_WITH = 'c'.repeat(40);

const PUSHED = 'b'.repeat(40);

const openedWith = (route: CanaryRoute): ConfigPullRequest =>
  ConfigPullRequest.pick({
    id: ConfigPullRequestId.of('pr_1'),
    searchId: SearchId.of('search_1'),
    candidateId: CandidateId.of('cand_x'),
    station: STATION,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('drop-small-pull-requests'),
    lineKey: 'delivery',
    source: {
      repository: Repository.of('acme/config'),
      path: 'teams/core/delivery.tf',
    },
    at: NOW,
    by: BY,
  })
    .commit(CommitSha.of('c'.repeat(40)), [], later(4))
    .open(
      {
        url: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
        number: 7,
        hostId: 707,
        repository: Repository.of('acme/config'),
        basedOn: BASED_ON,
        proposing: StationFingerprint.of('e'.repeat(64)),
      },
      later(5),
      route,
    );

const proposed = (input: {
  route: CanaryRoute;
  status?: ConfigPullRequestStatus['state'] | 'no answer';
  // Its newest commit before Spotlight tries to merge, and after that.
  heads?: readonly [string, string];
  live?: StationFingerprint;
  started?: CanaryStart;
  merging?: Error;
  // What GitHub says of it once it did not merge.
  afterwards?: ConfigPullRequestStatus['state'] | 'no answer';
}) => {
  const pullRequest = openedWith(input.route);
  const merged: string[] = [];
  const comments: string[] = [];
  const starts: unknown[] = [];
  const heads = input.heads ?? [OPENED_WITH, OPENED_WITH];
  let tried = false;
  const service = new StartProposedCanaries(
    partial<ConfigPullRequestRepository>({ find: async () => pullRequest }),
    partial<StartCanary>({
      start: async (...args) => {
        starts.push(args);
        return (
          input.started ?? {
            outcome: 'refused',
            reason: 'station-has-canary',
            detail: null,
          }
        );
      },
    }),
    partial<ConfigRepositoryPort>({
      statusOf: async () => {
        const state = (tried ? input.afterwards : input.status) ?? 'open';

        if (state === 'no answer') {
          throw new Error('GitHub is down');
        }

        return { state, closedAt: null, head: heads[tried ? 1 : 0] };
      },
      merged: async (_workspace, _at, head) => {
        tried = true;
        if (input.merging) {
          throw input.merging;
        }
        merged.push(head);
      },
      commented: async (_workspace, _at, body) => {
        comments.push(body);
      },
    }),
    partial<StationConfigs>({
      live: async () =>
        partial<LiveConfig>({ fingerprint: input.live ?? BASED_ON }),
    }),
    QUIET,
  );
  const opened = () =>
    service.pullRequestOpened(
      new ConfigPullRequestOpened(
        pullRequest.id,
        STATION.workspaceId,
        STATION.teamId,
        STATION.stationId,
        StationFingerprint.of('e'.repeat(64)),
        PullRequestUrl.of('https://github.com/acme/config/pull/7'),
        later(5),
      ),
    );

  return { opened, merged, comments, starts, service, pullRequest };
};

const REMOVAL = {
  kind: 'unused-removal',
  days: 60,
  onPass: 'merge',
} as const satisfies CanaryRoute;

describe('StartProposedCanaries (DOP-16)', () => {
  it('starts the canary its route promised, and says on the pull request why none started', async () => {
    const { opened, starts, comments } = proposed({
      route: { kind: 'canary', days: 9 },
    });

    await opened();

    expect(starts).toEqual([[expect.anything(), { by: 'spotlight' }]]);
    expect(comments).toEqual([
      'Spotlight did not start the canary this pull request describes: this station already tries another config on a share of its tasks, and is free again when that ends. Approve the pull request to start one once that changes, or judge the change yourself and merge or close it.',
    ]);
  });

  it('merges an unused skill’s removal at the commit it opened with, when the line’s onPass says merge', async () => {
    const { opened, merged, comments, starts } = proposed({ route: REMOVAL });

    await opened();

    expect(merged).toEqual(['c'.repeat(40)]);
    expect(comments).toEqual([]);
    expect(starts).toEqual([]);
  });

  it('leaves it to a person, and says so, when the live config moved on or GitHub refuses the merge', async () => {
    const moved = proposed({
      route: REMOVAL,
      live: StationFingerprint.of('f'.repeat(64)),
    });
    const refused = proposed({
      route: REMOVAL,
      merging: new Error('Required status checks are pending.'),
    });

    await moved.opened();
    await refused.opened();

    expect(moved.merged).toEqual([]);
    expect(moved.comments).toHaveLength(1);
    expect(refused.comments).toEqual(moved.comments);
  });

  it.each(['merged', 'closed'] as const)(
    'does not say that it could not merge a removal that GitHub has %s by then',
    async (afterwards) => {
      const refused = proposed({
        route: REMOVAL,
        merging: new Error('Pull Request is not mergeable'),
        afterwards,
      });

      await refused.opened();

      expect(refused.comments).toEqual([]);
    },
  );

  it('does not say that it could not merge a removal when GitHub does not say whether it did', async () => {
    const unanswered = proposed({
      route: REMOVAL,
      merging: new Error('No answer came'),
      afterwards: 'no answer',
    });

    await unanswered.opened();

    expect(unanswered.comments).toEqual([
      'Spotlight asked GitHub to merge this pull request and could not tell whether it did. If it is still open, Spotlight tries again every few hours; merge it yourself sooner, or close it.',
    ]);
  });

  it('says that it did not try to merge a removal when GitHub does not say how it stands', async () => {
    const unread = proposed({ route: REMOVAL, status: 'no answer' });

    await unread.opened();

    expect(unread.merged).toEqual([]);
    expect(unread.comments).toEqual([
      'Spotlight could not read how this pull request or the live config stands, so it did not try to merge it when it opened. Spotlight tries again every few hours while it stays open; merge it yourself sooner, or close it.',
    ]);
  });

  it.each([
    { when: 'before Spotlight looks', heads: [PUSHED, PUSHED] },
    { when: 'just before Spotlight merges', heads: [OPENED_WITH, PUSHED] },
  ] as const)(
    'does not promise to try again on a removal that somebody pushed to $when',
    async ({ heads }) => {
      const pushed = proposed({
        route: REMOVAL,
        heads,
        merging: new Error('Head branch was modified'),
      });

      await pushed.opened();

      expect(pushed.comments).toEqual([
        'Spotlight did not merge this pull request: it has a newer commit than the one Spotlight opened it with, and Spotlight merges only that one. Merge it yourself if you trust that commit, or close it.',
      ]);
    },
  );

  it('starts no canary and says why on a pull request that holds another commit than Spotlight wrote', async () => {
    const theirs = proposed({
      route: { kind: 'person', because: 'other-commit', days: 9 },
    });

    await theirs.opened();

    expect(theirs.starts).toEqual([]);
    expect(theirs.comments).toEqual([
      'Spotlight did not start the canary this pull request describes: its latest commit is not the one Spotlight wrote, so the canary would not test what you merge. Judge the change yourself and merge it, or close it.',
    ]);
  });

  it('does nothing for a removal the line only suggests, a change left to a person, or one GitHub already settled', async () => {
    for (const each of [
      proposed({ route: { ...REMOVAL, onPass: 'suggest' } }),
      proposed({
        route: { kind: 'person', because: 'undecidable', days: null },
      }),
      proposed({ route: REMOVAL, status: 'merged' }),
    ]) {
      await each.opened();

      expect([...each.merged, ...each.comments, ...each.starts]).toEqual([]);
    }
  });

  it('tries the merge again on a later check, without saying the refusal twice', async () => {
    const refused = proposed({
      route: REMOVAL,
      merging: new Error('Required status checks are pending.'),
    });
    const passing = proposed({ route: REMOVAL });

    await refused.opened();
    await refused.service.mergedLater(refused.pullRequest);
    await passing.service.mergedLater(passing.pullRequest);

    expect(refused.comments).toHaveLength(1);
    expect(passing.merged).toEqual(['c'.repeat(40)]);
  });
});
