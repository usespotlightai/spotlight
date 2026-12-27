import { OpenLeftCandidatePullRequestHandler } from '@replays/application/commands/handlers/open-left-candidate-pull-request.handler';
import { OpenLeftCandidatePullRequestCommand } from '@replays/application/commands/open-left-candidate-pull-request.command';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import {
  ACTOR,
  STATION_VIEW,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { TeamAccess } from '@replays/application/services/team-access';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { LiveConfigChangedError } from '@replays/domain/exceptions/live-config-changed.error';
import { NOW, SEARCH_ID, STATION } from '@replays/domain/replays.fake-spec';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { describe, expect, it } from 'vitest';

const LEFT = CandidateId.of('candidate_one');
const LIVE = StationFingerprint.of('a'.repeat(64));

// The aggregate spec proves the rule; here the search only records whom it was taken by.
const leftToAPersonSearch = (): Search => {
  const search: Search = partial<Search>({
    id: SEARCH_ID,
    workspaceId: STATION.workspaceId,
    station: STATION,
    leftCandidateTaken: (by, live, at) => {
      if (!live?.equals(LIVE)) {
        throw new LiveConfigChangedError();
      }

      const events = [
        new SearchCandidatePicked(SEARCH_ID, STATION.workspaceId, LEFT, by),
      ];

      return partial<Search>({
        ...search,
        pick: { outcome: 'picked', candidateId: LEFT, decidedAt: at },
        pullEvents: () => events,
      });
    },
  });

  return search;
};

const opening = async (
  search: Search,
  { mayPlan = true, openAtStation = false, live = LIVE } = {},
) => {
  const saved: Search[] = [];
  const outcome = await new OpenLeftCandidatePullRequestHandler(
    partial<ReplaysAccess>({
      forTeam: async () => partial<TeamAccess>({ mayPlan }),
      searchOn: async () => search,
    }),
    partial<SearchRepository>({
      locked: async () => search,
      save: async (each) => {
        saved.push(each);
      },
    }),
    partial<ConfigPullRequestRepository>({
      openAtStation: async () => openAtStation,
    }),
    partial<SetHealths>({
      standardAt: async () => ({
        minGain: 0,
        threshold: null,
        fingerprint: live,
      }),
    }),
    { now: () => NOW, sleep: async () => {} },
    TRANSACTION,
  ).execute(
    new OpenLeftCandidatePullRequestCommand(
      STATION_VIEW.teamId.value,
      SEARCH_ID.value,
      ACTOR,
    ),
  );

  return { outcome, saved };
};

describe('opening the config pull request of a candidate a search left to a person (R11-P3-25)', () => {
  it('picks the candidate in the person’s name, so its config pull request opens like any pick’s', async () => {
    const search = leftToAPersonSearch();
    const { outcome, saved } = await opening(search);

    expect(outcome).toEqual({ outcome: 'updated', id: SEARCH_ID.value });
    expect(saved.map((each) => each.pick)).toEqual([
      { outcome: 'picked', candidateId: LEFT, decidedAt: NOW },
    ]);
    expect(saved[0]?.pullEvents()).toEqual([
      new SearchCandidatePicked(
        SEARCH_ID,
        search.workspaceId,
        LEFT,
        ChangeActor.of(ACTOR, search.workspaceId),
      ),
    ]);
  });

  it('takes nothing while the station has an open config pull request, nor for a caller who may not plan', async () => {
    await expect(
      opening(leftToAPersonSearch(), { openAtStation: true }),
    ).rejects.toThrow('already has an open configuration pull request');

    const forbidden = await opening(leftToAPersonSearch(), { mayPlan: false });

    expect(forbidden.outcome).toEqual({ outcome: 'forbidden', act: 'plan' });
    expect(forbidden.saved).toEqual([]);
  });

  it('takes nothing once the station config moved on from the search’s seed, as a pull request from it would close as stale', async () => {
    await expect(
      opening(leftToAPersonSearch(), {
        live: StationFingerprint.of('b'.repeat(64)),
      }),
    ).rejects.toThrow('The station configuration has changed');
  });
});
