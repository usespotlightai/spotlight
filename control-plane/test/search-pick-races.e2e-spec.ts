import { randomUUID } from 'node:crypto';

import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { aSearch, later, NOW } from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import * as schema from './support/schema';
import {
  app,
  BUILD,
  DELIVERY,
  db,
  openSearchFlow,
  team,
} from './support/search-flow';
import { writtenMeanwhile } from './support/written-meanwhile';

openSearchFlow();

const TERSE = CandidateId.of('candidate_terse');

// A search of the station that ended with its one candidate picked, before anybody heard of it.
const pickedSearch = async (): Promise<Search> => {
  const run = RunId.of(randomUUID());
  const proposed = aSearch({ id: randomUUID() })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: Money.of(1, 'USD'), unpriced: 0 },
      NOW,
      () => run,
      true,
    )
    .acceptProposal(
      run,
      {
        candidateId: TERSE,
        name: CandidateName.searched('terse'),
        replayId: ReplayId.of('replay_terse'),
      },
      null,
    );
  const picked = Search.rehydrate({
    id: proposed.id,
    station: {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: LineId.of(DELIVERY),
      stationId: StationId.of(BUILD),
    },
    setId: proposed.setId,
    agent: proposed.agent,
    budget: proposed.budget,
    objective: proposed.objective,
    aim: proposed.aim,
    gate: proposed.gate,
    split: proposed.split,
    calibrates: proposed.calibrates,
    seed: proposed.seed,
    iterations: proposed.iterations,
    stage: {
      kind: 'finished',
      endedAt: later(3),
      stopReason: 'iterations-spent',
      heldOut: [],
      dropped: [],
      pick: { outcome: 'picked', candidateId: TERSE },
    },
    asks: proposed.asks,
    trigger: proposed.trigger,
    startedAt: proposed.startedAt,
    judgeSpends: [],
    version: 0,
  });

  await app.get(DrizzleSearchRepository).add(picked);

  return picked;
};

const heard = (search: Search) =>
  app
    .get(PickSearchCandidates)
    .candidatePicked(
      new SearchCandidatePicked(search.id, team.workspaceId, TERSE),
    );

const pullRequestsOf = (search: Search) =>
  db
    .select()
    .from(schema.configPullRequest)
    .where(eq(schema.configPullRequest.searchId, search.id.value));

const pickOf = async (search: Search) =>
  (await app.get(DrizzleSearchRepository).find(search.id))?.pick?.outcome;

// The next one finds the station free.
afterEach(async () => {
  await db.delete(schema.configPullRequest);
});

describe('the news of a pick that two servers work on', () => {
  it('asks for one pull request and keeps the pick when both hear it at once', async () => {
    const search = await pickedSearch();

    await Promise.all([heard(search), heard(search)]);

    expect(await pullRequestsOf(search)).toHaveLength(1);
    expect(await pickOf(search)).toBe('picked');
  });

  it('asks for none while the other takes the pick back, but has yet to commit that', async () => {
    const search = await pickedSearch();

    await writtenMeanwhile(
      db,
      (tx) =>
        tx
          .update(schema.replaySearch)
          .set({ pick: { outcome: 'declined', reason: 'pull-request-open' } })
          .where(eq(schema.replaySearch.id, search.id.value)),
      'select "id"%',
      () => heard(search),
    );

    expect(await pullRequestsOf(search)).toEqual([]);
    expect(await pickOf(search)).toBe('declined');
  });
});
