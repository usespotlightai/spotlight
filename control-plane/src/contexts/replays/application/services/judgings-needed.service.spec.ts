import { JudgingsNeeded } from '@replays/application/services/judgings-needed.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aReplay,
  aSearch,
  BY,
  candidateOf,
  NOW,
  SEARCH_ID,
} from '@replays/domain/replays.fake-spec';
import type { JudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('replay_run_0');

const ofTheSearch = (): Replay =>
  aReplay({
    id: 'replay_seed',
    candidate: candidateOf('live'),
    searchId: SEARCH_ID,
  });

const needs = (replay: Replay | null, search: Search | null) =>
  new JudgingsNeeded(
    { ranAs: async () => replay },
    {
      find: async (id) => (id.equals(SEARCH_ID) ? search : null),
    },
  );

const neededAt = (
  replay: Replay | null,
  search: Search | null,
  attempts: readonly JudgingAttempt[],
): Promise<readonly boolean[]> =>
  Promise.all(attempts.map((each) => needs(replay, search).needed(RUN, each)));

describe('JudgingsNeeded', () => {
  const cut = ofTheSearch().stop(NOW, BY, 'search-ended');

  it('needs no judging its cut replay alone would read once a person stopped the search, and still needs those others read', async () => {
    const stopped = aSearch().stop(NOW, BY);

    expect(await neededAt(cut, stopped, [1, 3, 4])).toEqual([
      false,
      false,
      false,
    ]);
    expect(await neededAt(cut, stopped, [2, 5, 6, 7])).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it.each([
    ['was turned off', () => aSearch().turnOff(NOW)],
    [
      'gave way to the search of a pattern',
      () => aSearch().supersededByPattern(NOW),
    ],
  ])(
    'needs no judging of a replay cut short by a search that %s',
    async (_way, search) => {
      expect(await neededAt(cut, search(), [1])).toEqual([false]);
    },
  );

  it('needs no comparison of a search nobody wants any more, though its replay finished, and any other one', async () => {
    const finished = ofTheSearch();
    const comparisonNeeded = (replay: Replay | null, search: Search | null) =>
      needs(replay, search).comparisonNeeded(RUN);

    for (const left of [
      aSearch().stop(NOW, BY),
      aSearch().turnOff(NOW),
      aSearch().supersededByPattern(NOW),
    ]) {
      expect(await comparisonNeeded(finished, left)).toBe(false);
    }
    expect(await comparisonNeeded(finished, aSearch())).toBe(true);
    expect(await comparisonNeeded(finished, aSearch().judgeChanged(NOW))).toBe(
      true,
    );
    expect(await comparisonNeeded(null, aSearch().stop(NOW, BY))).toBe(true);
    expect(
      await comparisonNeeded(
        aReplay({ id: 'replay_check', candidate: candidateOf('live') }),
        aSearch().stop(NOW, BY),
      ),
    ).toBe(true);
  });

  it('needs every judging of a search that stopped another way, of a replay that ended its own way, or of a run of no search', async () => {
    const stopped = aSearch().stop(NOW, BY);

    expect(await neededAt(cut, aSearch().judgeChanged(NOW), [1])).toEqual([
      true,
    ]);
    expect(await neededAt(ofTheSearch(), stopped, [1])).toEqual([true]);
    expect(
      await neededAt(ofTheSearch().stop(NOW, BY, 'requested'), stopped, [1]),
    ).toEqual([true]);
    expect(await neededAt(null, stopped, [1])).toEqual([true]);
    expect(await neededAt(cut, null, [1])).toEqual([true]);
  });
});
