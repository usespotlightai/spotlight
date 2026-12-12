import { OpenLeftCandidatePullRequestHandler } from '@replays/application/commands/handlers/open-left-candidate-pull-request.handler';
import { OpenLeftCandidatePullRequestCommand } from '@replays/application/commands/open-left-candidate-pull-request.command';
import type { LinesPort } from '@replays/application/ports/lines.port';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import {
  ACTOR,
  CLOCK,
  IDS,
  STATION_VIEW,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { TeamAccess } from '@replays/application/services/team-access';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { NoLeftCandidateError } from '@replays/domain/exceptions/no-left-candidate.error';
import { SEARCH_ID, STATION } from '@replays/domain/replays.fake-spec';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const LEFT = CandidateId.of('cand_left');

const aSearch = (pick: SearchPick | null): Search => {
  const search: Search = partial<Search>({
    id: SEARCH_ID,
    workspaceId: STATION.workspaceId,
    station: STATION,
    pick,
    proposals: [
      partial<SearchProposal>({
        candidateId: LEFT,
        name: CandidateName.searched('no-checks-tool'),
      }),
    ],
    leftCandidateTaken: () => {
      if (pick?.outcome !== 'declined' || !pick.leftToAPerson) {
        throw new NoLeftCandidateError();
      }

      return aSearch({ outcome: 'picked', candidateId: pick.leftToAPerson });
    },
  });

  return search;
};

const opening = async (search: Search, mayPlan = true) => {
  const saved: Search[] = [];
  const added: ConfigPullRequest[] = [];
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
      add: async (each) => {
        added.push(each);
      },
    }),
    partial<LinesPort>({ station: async () => STATION_VIEW }),
    IDS,
    CLOCK,
    TRANSACTION,
  ).execute(
    new OpenLeftCandidatePullRequestCommand(
      STATION_VIEW.teamId.value,
      SEARCH_ID.value,
      ACTOR,
    ),
  );

  return { outcome, saved, added };
};

describe('opening the config pull request of a candidate a search left to a person (R11-P3-25)', () => {
  it('picks the candidate and opens its config pull request in the person’s name', async () => {
    const { outcome, saved, added } = await opening(
      aSearch({
        outcome: 'declined',
        reason: 'needs-a-person',
        leftToAPerson: LEFT,
      }),
    );

    expect(outcome).toEqual({ outcome: 'updated', id: SEARCH_ID.value });
    expect(saved.map((each) => each.pick)).toEqual([
      { outcome: 'picked', candidateId: LEFT },
    ]);
    expect(added).toHaveLength(1);
    expect(added[0]?.origin).toEqual({
      kind: 'search',
      searchId: SEARCH_ID,
      candidateId: LEFT,
    });
  });

  it('opens nothing for a search that left no candidate, nor for a caller who may not plan', async () => {
    await expect(
      opening(aSearch({ outcome: 'declined', reason: 'no-candidate' })),
    ).rejects.toThrow('The search left no candidate to a person.');

    const forbidden = await opening(
      aSearch({
        outcome: 'declined',
        reason: 'needs-a-person',
        leftToAPerson: LEFT,
      }),
      false,
    );

    expect(forbidden.outcome).toEqual({ outcome: 'forbidden', act: 'plan' });
    expect(forbidden.added).toEqual([]);
  });
});
