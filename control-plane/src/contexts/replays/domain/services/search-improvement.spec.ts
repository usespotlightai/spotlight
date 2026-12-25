import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aBudget,
  aSearch,
  aSet,
  endOf,
  FINGERPRINT,
  later,
  measuresOf,
  NOW,
  replayedAs,
  replayFor,
  runIds,
  searchRunIds,
  slots,
  unjudgedAs,
} from '@replays/domain/replays.fake-spec';
import {
  improvedOnBestBefore,
  seedJudgedNone,
} from '@replays/domain/services/search-improvement';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(10);

const NONE = ModelSpent.of([], 0);

const proposedIn = (
  search: Search,
  number: number,
  name: string,
  ids: () => RunId,
): Search => {
  const run = RunId.of(`search_run_${number}`);

  return search
    .acceptProposal(
      run,
      {
        candidateId: CandidateId.of(`candidate_${name}`),
        name: CandidateName.searched(name),
        replayId: ReplayId.of(`replay_${name}`),
      },
      null,
    )
    .recordRunEnd(run, { failed: false, started: true }, later(number), ids)
    .recordAgentSpend(run, NONE, later(number), ids);
};

const searchWith = (objective: SearchObjective = 'success'): Search => {
  const ids = searchRunIds();
  const seeded = aSearch({
    set: SET,
    objective,
    budget: aBudget({ iterations: 5 }),
  }).recordReplayEndState(
    ReplayId.of('replay_seed'),
    'finished',
    { spent: Money.of(10, 'USD'), unpriced: 0 },
    NOW,
    ids,
    false,
  );
  const first = proposedIn(seeded, 1, 'firmer', ids).recordReplayEndState(
    ReplayId.of('replay_firmer'),
    'finished',
    { spent: Money.of(1, 'USD'), unpriced: 0 },
    later(1),
    ids,
    true,
  );

  return proposedIn(first, 2, 'terse', ids);
};

const replayOf = (
  search: Search,
  id: string,
  candidate: string,
  succeeds: (original: string) => boolean,
  cost: Parameters<typeof replayedAs>[2] = 1,
) =>
  replayedAs(
    replayFor(
      SET,
      id,
      candidate,
      id === 'replay_seed' ? null : search.split.searchedRuns,
      id === 'replay_seed',
    ),
    (original) => (succeeds(original) ? 'completed' : 'failed'),
    cost,
  );

const TERSE = ReplayId.of('replay_terse');

describe('improvedOnBestBefore', () => {
  it('in a search for success, counts a candidate that clearly beats the best config before its iteration', () => {
    const search = searchWith();
    const replays = [
      replayOf(search, 'replay_seed', 'candidate_live', () => false),
      replayOf(search, 'replay_firmer', 'candidate_firmer', () => false),
      replayOf(search, 'replay_terse', 'candidate_terse', () => true),
    ];

    expect(
      improvedOnBestBefore(
        search,
        TERSE,
        replays.map((each) => each.outcome()),
        0.05,
      ),
    ).toBe(true);
  });

  it('does not count one that only matches the best before it, though it beats the seed', () => {
    const search = searchWith();
    const replays = [
      replayOf(search, 'replay_seed', 'candidate_live', () => false),
      replayOf(search, 'replay_firmer', 'candidate_firmer', () => true),
      replayOf(search, 'replay_terse', 'candidate_terse', () => true),
    ];

    expect(
      improvedOnBestBefore(
        search,
        TERSE,
        replays.map((each) => each.outcome()),
        0.05,
      ),
    ).toBe(false);
  });

  it('in a search for cost, counts one cheaper than the best before it at a success that is not worse', () => {
    const search = searchWith('cost');
    const replays = (terseCost: number, terseSucceeds: boolean) => [
      replayOf(search, 'replay_seed', 'candidate_live', () => true, 2),
      replayOf(search, 'replay_firmer', 'candidate_firmer', () => true, 2),
      replayOf(
        search,
        'replay_terse',
        'candidate_terse',
        () => terseSucceeds,
        terseCost,
      ),
    ];

    expect(
      improvedOnBestBefore(
        search,
        TERSE,
        replays(1, true).map((each) => each.outcome()),
        0.05,
      ),
    ).toBe(true);
    expect(
      improvedOnBestBefore(
        search,
        TERSE,
        replays(2, true).map((each) => each.outcome()),
        0.05,
      ),
    ).toBe(false);
    expect(
      improvedOnBestBefore(
        search,
        TERSE,
        replays(1, false).map((each) => each.outcome()),
        0.05,
      ),
    ).toBe(false);
  });

  it('in a search for cost, still counts a cheaper one when a run of the best before it has no price', () => {
    const search = searchWith('cost');
    const [first] = search.split.searchedRuns;
    const exceptFirst = (original: string) =>
      original === first.value ? null : 2;
    const replays = [
      replayOf(
        search,
        'replay_seed',
        'candidate_live',
        () => true,
        exceptFirst,
      ),
      replayOf(
        search,
        'replay_firmer',
        'candidate_firmer',
        () => true,
        exceptFirst,
      ),
      replayOf(search, 'replay_terse', 'candidate_terse', () => true, 1),
    ];

    expect(
      improvedOnBestBefore(
        search,
        TERSE,
        replays.map((each) => each.outcome()),
        0.05,
      ),
    ).toBe(true);
  });

  it('counts no improvement from a candidate whose replay did not finish, or that the search never proposed', () => {
    const search = searchWith();
    const seed = replayOf(search, 'replay_seed', 'candidate_live', () => false);

    expect(
      improvedOnBestBefore(
        search,
        TERSE,
        [
          seed.outcome(),
          replayFor(SET, 'replay_terse', 'candidate_terse', null).outcome(),
        ],
        0.05,
      ),
    ).toBe(false);
    expect(
      improvedOnBestBefore(
        search,
        ReplayId.of('replay_stranger'),
        [seed.outcome()],
        0.05,
      ),
    ).toBe(false);
  });
});

describe('seedJudgedNone', () => {
  const SEED = ReplayId.of('replay_seed');
  const seedReplay = () => replayFor(SET, 'replay_seed', 'live', null, true);
  const search = () => aSearch({ set: SET });

  it('is true once the seed replay finished with no entry judged, as when no task has a change to compare with', () => {
    expect(
      seedJudgedNone(search(), SEED, [unjudgedAs(seedReplay()).outcome()]),
    ).toBe(true);
  });

  it('is false when the judge failed for another reason, which the next replay may not meet', () => {
    expect(
      seedJudgedNone(search(), SEED, [
        unjudgedAs(seedReplay(), 'errored').outcome(),
      ]),
    ).toBe(false);
    expect(
      seedJudgedNone(search(), SEED, [
        unjudgedAs(seedReplay(), 'interrupted').outcome(),
      ]),
    ).toBe(false);
  });

  it('is false for a seed stopped at its ceiling once one of its runs ended, though the rest were never run', () => {
    const reserved = seedReplay().reserving(slots(1), runIds(), new Date());
    const run = present(reserved.entries.find((each) => each.run)?.run);
    const capped = reserved
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('completed'))
      .measure(run, measuresOf(200, 60_000, 10), later(1))
      .ceilingReachedAt(later(2));

    expect(capped.current).toBe('ceiling-reached');
    expect(capped.ranOriginals).toHaveLength(1);
    expect(seedJudgedNone(search(), SEED, [capped.outcome()])).toBe(false);
  });

  it('is false when the seed judged an entry, did not finish, or the replay is not the seed', () => {
    const judged = replayedAs(seedReplay(), () => 'completed');

    expect(seedJudgedNone(search(), SEED, [judged.outcome()])).toBe(false);
    expect(seedJudgedNone(search(), SEED, [seedReplay().outcome()])).toBe(
      false,
    );
    expect(
      seedJudgedNone(search(), ReplayId.of('replay_other'), [
        unjudgedAs(seedReplay()).outcome(),
      ]),
    ).toBe(false);
  });
});
