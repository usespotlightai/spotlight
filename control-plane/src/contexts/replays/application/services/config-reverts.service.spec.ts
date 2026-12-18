import { ConfigReverts } from '@replays/application/services/config-reverts.service';
import {
  CLOCK,
  IDS,
  InMemoryConfigPullRequests,
  STATION_VIEW,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestVersionConflictError } from '@replays/domain/exceptions/config-pull-request-version-conflict.error';
import { BY, later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const LINK = 'https://github.com/acme/platform/pull/7';

const BASED_ON = StationFingerprint.of('d'.repeat(64));

const PROPOSED = StationFingerprint.of('e'.repeat(64));

const pick = (id: string, live: boolean): ConfigPullRequest => {
  const merged = ConfigPullRequest.pick({
    id: ConfigPullRequestId.of(id),
    searchId: SearchId.of('5d1e2f3a-4b5c-4d6e'),
    candidateId: CandidateId.of('candidate_terse'),
    station: STATION,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('terse'),
    lineKey: 'delivery',
    source: STATION_VIEW.source,
    at: NOW,
    by: BY,
  })
    .open(
      {
        url: PullRequestUrl.of(LINK),
        number: 7,
        hostId: 707,
        repository: Repository.of('acme/platform'),
        basedOn: BASED_ON,
        proposing: PROPOSED,
      },
      later(5),
    )
    .recordHostClose({ merged: true, at: later(9) });

  return live
    ? merged.liveSeen({ fingerprint: PROPOSED, status: null }, later(10))
    : merged;
};

const revertsWith = (...stored: ConfigPullRequest[]) => {
  const pullRequests = new InMemoryConfigPullRequests();

  for (const each of stored) {
    pullRequests.stored.set(each.id.value, each);
  }

  const reverts = new ConfigReverts(
    pullRequests,
    {
      station: async (_lineId, stationId) =>
        stationId.equals(STATION.stationId) ? STATION_VIEW : null,
    },
    IDS,
    CLOCK,
    TRANSACTION,
  );

  return { reverts, pullRequests };
};

const asked = { workspaceId: STATION.workspaceId.value, pullRequest: LINK };

describe('reverting a pick that made the station worse (R11-P3-45)', () => {
  it('proposes a revert pull request of the live pick, once', async () => {
    const { reverts, pullRequests } = revertsWith(pick('pr_1', true));

    const first = await reverts.propose(asked);
    const again = await reverts.propose(asked);

    expect(first).toMatchObject({ outcome: 'proposed' });
    expect(again).toEqual(first);

    const revert = [...pullRequests.stored.values()].find(
      (each) => each.reverts !== null,
    );

    expect(revert?.reverts?.value).toBe('pr_1');
    expect(revert?.current).toBe('opening');
  });

  it('refuses a pull request Spotlight did not open, or a pick the station no longer runs', async () => {
    expect(
      await revertsWith().reverts.propose({
        ...asked,
        pullRequest: 'https://github.com/acme/platform/pull/70',
      }),
    ).toEqual({
      outcome: 'refused',
      reason: 'Spotlight did not open this pull request.',
    });
    expect(
      await revertsWith(pick('pr_1', false)).reverts.propose(asked),
    ).toEqual({
      outcome: 'refused',
      reason: 'The change is not live at the station.',
    });
  });

  it('answers a duplicate delivery that lost the race with the revert the other proposed', async () => {
    const { reverts, pullRequests } = revertsWith(pick('pr_1', true));
    const add = pullRequests.add.bind(pullRequests);

    pullRequests.add = async (added) => {
      await add(added);
      throw new ConfigPullRequestVersionConflictError(added.id.value);
    };

    expect(await reverts.propose(asked)).toMatchObject({
      outcome: 'proposed',
    });
  });

  it('refuses while another pull request holds the station', async () => {
    const { reverts, pullRequests } = revertsWith(pick('pr_1', true));

    pullRequests.openAtStation = async () => true;

    expect(await reverts.propose(asked)).toEqual({
      outcome: 'refused',
      reason: 'A config pull request for the station is open.',
    });
  });
});
