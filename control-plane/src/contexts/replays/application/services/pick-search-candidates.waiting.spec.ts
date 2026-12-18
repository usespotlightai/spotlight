import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import {
  CLOCK,
  calibrationsFor,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  liveFrom,
  QUIET,
  TRANSACTION,
  signalsShowing,
} from '@replays/application/services/replays.fake-spec';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import {
  aSearch,
  aSet,
  BY,
  candidateOf,
  later,
  NOW,
  replayedAs,
  replayFor,
  searchRunIds,
} from '@replays/domain/replays.fake-spec';
import { scoresOf } from '@replays/domain/services/search-scores';
import type { Block } from '@replays/domain/value-objects/block-shape';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const FIX = CandidateId.of('candidate_fix');
const FIX_PROMPT = 'Build it. The shell tool is Bash.';
const RUN_ONE = RunId.of('search_run_1');
const charged = { spent: Money.of(1, 'USD'), unpriced: 0 };

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;

/**
 * A finished search whose one candidate did clearly better than the live
 * config on its held-out tasks: the live config failed every one of them,
 * the candidate none. Its pick proves it.
 */
const provenSearch = async (): Promise<Search> => {
  const set = aSet(30);
  const ids = searchRunIds();
  const searching = aSearch({ set })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      charged,
      NOW,
      ids,
      true,
    )
    .acceptProposal(
      RUN_ONE,
      {
        candidateId: FIX,
        name: CandidateName.searched('fix'),
        replayId: ReplayId.of('replay_fix'),
      },
      null,
    );
  const heldOutRuns = new Set(
    searching.split.heldOutRuns.map((each) => each.value),
  );
  const seed = replayedAs(
    replayFor(set, 'replay_seed', 'candidate_live', null, true),
    (original) => (heldOutRuns.has(original) ? 'failed' : 'completed'),
  );
  const searched = replayedAs(
    replayFor(set, 'replay_fix', FIX.value, searching.split.searchedRuns),
    () => 'completed',
  );
  let built = searching
    .recordRunEnd(RUN_ONE, { failed: false, started: true }, later(1), ids)
    .recordAgentSpend(RUN_ONE, ModelSpent.of([], 0), later(1), ids)
    .recordReplayEndState(
      ReplayId.of('replay_fix'),
      'finished',
      charged,
      later(2),
      ids,
      true,
    );

  while (built.activeRun) {
    const run = built.activeRun;

    built = built
      .recordRunEnd(run, { failed: false, started: true }, later(3), ids)
      .recordAgentSpend(run, ModelSpent.of([], 0), later(3), ids);
  }

  const holding = built.heldOutFrom(
    scoresOf(
      built,
      [seed, searched].map((each) => each.outcome()),
      0.05,
    ),
    () => ReplayId.of('replay_held_out_fix'),
    later(4),
  );
  const heldOut = replayedAs(
    replayFor(set, 'replay_held_out_fix', FIX.value, holding.split.heldOutRuns),
    () => 'completed',
  );
  const finished = holding.heldOut.reduce(
    (each, held) =>
      each.recordReplayEndState(
        held.replay.replayId,
        'finished',
        charged,
        later(5),
        ids,
        true,
      ),
    holding,
  );

  for (const each of [seed, searched, heldOut]) {
    await memory.replayRepository.add(each);
  }
  for (const each of [
    candidateOf('live'),
    candidateOf(
      'searched',
      FIX.value,
      null,
      null,
      StationFingerprint.of('e'.repeat(64)),
      [],
      { prompt: FIX_PROMPT },
    ),
  ]) {
    memory.candidates.set(each.id.value, each);
  }
  finished.pullEvents();
  memory.searches.set(finished.id.value, finished);

  return finished;
};

const picking = () =>
  new PickSearchCandidates(
    memory.searchRepository,
    memory.replayRepository,
    pullRequests,
    memory.candidateRepository,
    memory.scheduleRepository,
    new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    ),
    signalsShowing(),
    suppliers.lines,
    new SearchThresholds(
      memory.setRepository,
      suppliers.lines,
      calibrationsFor(memory, suppliers),
    ),
    suppliers.configs,
    IDS,
    CLOCK,
    TRANSACTION,
    QUIET,
  );

const ended = (search: Search) =>
  new SearchEnded(
    search.id,
    search.workspaceId,
    'finished',
    search.stopReason ?? 'turned-off',
    null,
    [],
  );

// Another search's pick at the same station, as #1085 of search A.
const OTHER = ConfigPullRequestId.of('pr_other');

const otherOpened = async (search: Search): Promise<ConfigPullRequest> => {
  const opened = ConfigPullRequest.pick({
    id: OTHER,
    searchId: SearchId.of('search_other'),
    candidateId: CandidateId.of('candidate_other'),
    station: search.station,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('other'),
    lineKey: 'delivery',
    source: {
      repository: Repository.of('acme/platform'),
      path: 'teams/core/delivery.tf',
    },
    at: NOW,
    by: BY,
  }).open(
    {
      url: PullRequestUrl.of('https://github.com/acme/platform/pull/1085'),
      number: 1085,
      hostId: 1085,
      repository: Repository.of('acme/platform'),
      basedOn: search.seed.fingerprint,
      proposing: StationFingerprint.of('c'.repeat(64)),
    },
    later(6),
  );

  await pullRequests.add(opened);

  return opened;
};

const otherMerged = async (): Promise<void> => {
  const opened = await pullRequests.find(OTHER);

  if (!opened) {
    throw new Error('the other pull request is not stored');
  }

  await pullRequests.save(
    opened.recordHostClose({ merged: true, at: later(7) }),
  );
};

// The merged pull request changed these fields of the live config.
const liveAfterMerge = (fields: Block) => {
  const live = liveFrom(suppliers.configs);

  suppliers.configs.live = async () => {
    const read = await live();

    return {
      ...read,
      fingerprint: StationFingerprint.of('c'.repeat(64)),
      block: StationBlock.of({ ...read.block.value, ...fields }),
    };
  };
};

const pickOf = (search: Search) => memory.searches.get(search.id.value)?.pick;

const eventsOf = <T extends DomainEvent>(
  kind: new (...args: never[]) => T,
): T[] => memory.events.filter((each): each is T => each instanceof kind);

beforeEach(() => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  pullRequests = new InMemoryConfigPullRequests();
});

describe('a proven pick that finds another config pull request open at its station (R11-P1-104)', () => {
  it('waits for it, and picks once it merged, as a first pick opens its own', async () => {
    const search = await provenSearch();

    await otherOpened(search);
    await picking().searchEnded(ended(search));

    expect(pickOf(search)).toMatchObject({
      outcome: 'declined',
      reason: 'pull-request-open',
      waitingCandidate: FIX,
    });

    // Still open: the reconsider pass leaves it waiting.
    memory.events.splice(0);
    await picking().reconsiderNow();

    expect(pickOf(search)).toMatchObject({ reason: 'pull-request-open' });
    expect(memory.events).toEqual([]);

    await otherMerged();
    await picking().pullRequestSettled(OTHER);

    expect(pickOf(search)).toMatchObject({
      outcome: 'picked',
      candidateId: FIX,
    });

    const picked = present(firstOf(eventsOf(SearchCandidatePicked)));

    expect(picked.candidateId).toEqual(FIX);

    await picking().candidatePicked(picked);

    expect((await pullRequests.forCandidate(search.id, FIX))?.current).toBe(
      'opening',
    );
  });

  it('picks a stranded decline from before this fix on the reconsider pass after deploy, once the other pull request merged, with no candidate kept', async () => {
    const search = await provenSearch();

    await otherOpened(search);
    await picking().searchEnded(ended(search));

    const proven = memory.searches.get(search.id.value);
    const proofs = proven?.pick?.proofs;

    // As the release before kept it: the reason and proofs, no waiting candidate.
    memory.searches.set(
      search.id.value,
      search.picked({
        outcome: 'declined',
        reason: 'pull-request-open',
        proofs,
      }),
    );
    await otherMerged();
    // The merge changed only a field the fix leaves alone.
    liveAfterMerge({ tools: ['checks'] });
    memory.events.splice(0);

    await picking().reconsiderNow();

    expect(pickOf(search)).toMatchObject({
      outcome: 'picked',
      candidateId: FIX,
    });
    expect(eventsOf(SearchCandidatePicked)).toHaveLength(1);
  });

  it('declines as live-changed, and tells it, when the merged pull request changed a field the fix writes', async () => {
    const search = await provenSearch();

    await otherOpened(search);
    await picking().searchEnded(ended(search));
    await otherMerged();
    liveAfterMerge({ prompt: 'Build it. Use bash once.' });
    memory.events.splice(0);

    await picking().pullRequestSettled(OTHER);

    expect(pickOf(search)).toMatchObject({
      outcome: 'declined',
      reason: 'live-changed',
    });
    expect(eventsOf(SearchPickDeclined).map((each) => each.reason)).toEqual([
      'live-changed',
    ]);
    expect(eventsOf(SearchCandidatePicked)).toEqual([]);
  });
});
