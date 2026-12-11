import { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aBudget,
  AGENT,
  aReplay,
  aSet,
  BY,
  candidateOf,
  NOW,
  runIds,
  SEARCH_ID,
  searchRunIds,
  sha256,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  calibratesStationNow,
  keptBySearch,
} from '@replays/domain/services/kept-calibration';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { describe, expect, it } from 'vitest';

const set = aSet(10);

const patternSearch = (): Search =>
  Search.start({
    id: SEARCH_ID,
    calibrates: true,
    set: set.snapshot,
    agent: AGENT,
    budget: aBudget(),
    objective: 'pattern',
    aim: PatternAim.of({
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls bash, and the call fails',
      gate: 'yes',
      tasks: set.entries.slice(0, 3).map((each) => each.taskId),
      runs: [],
    }),
    split: HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: set.entries,
      hash: sha256,
    }),
    seed: {
      candidate: candidateOf('live').asSeed,
      replayId: ReplayId.of('replay_seed'),
    },
    trigger: 'request',
    requests: [],
    asks: [
      SearchAsk.of({
        id: CandidateId.of('ask_pattern'),
        name: CandidateName.searched('pattern'),
        hypothesis: Hypothesis.of('The agents keep failing a bash call.'),
        requestedBy: null,
        from: 1,
      }),
    ],
    at: NOW,
    by: BY,
  });

const seedOf = (searchId = SEARCH_ID) =>
  aReplay({
    id: 'replay_seed',
    searchId,
    candidate: candidateOf('live'),
    repeats: 2,
    calibration: true,
    ceiling: 6,
  }).reserving(slots(1), runIds(), new Date());

describe('a seed its search kept as the station’s calibration', () => {
  it('is the station’s calibration once its pattern’s reading cut the search short, and not while the search runs', () => {
    const running = patternSearch();
    const cutShort = running.reproduced(
      { tasks: 3, shown: 1, scored: 6, otherShown: 0, otherScored: 0 },
      NOW,
      searchRunIds(),
    );
    const seed = seedOf();

    expect(cutShort.stopReason).toBe('not-replay-provable');
    expect(keptBySearch(seed, cutShort)).toBe(true);
    expect(calibratesStationNow(seed, [cutShort])).toBe(true);
    expect(keptBySearch(seed, running)).toBe(false);
    expect(calibratesStationNow(seed, [running])).toBe(false);
    expect(keptBySearch(seed, null)).toBe(false);
  });
});
