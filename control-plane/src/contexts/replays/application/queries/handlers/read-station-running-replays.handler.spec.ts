import { ReadStationRunningReplaysHandler } from '@replays/application/queries/handlers/read-station-running-replays.handler';
import { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import {
  accessFor,
  FakeSuppliers,
  InMemoryChecks,
  InMemoryReplays,
  PERSON,
} from '@replays/application/services/replays.fake-spec';
import {
  aCheck,
  aReplay,
  aSearch,
  aSet,
  BY,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { beforeEach, describe, expect, it } from 'vitest';

describe('ReadStationRunningReplaysHandler', () => {
  let memory: InMemoryReplays;
  let checks: InMemoryChecks;
  let handler: ReadStationRunningReplaysHandler;

  const read = (stationId = STATION.stationId.value) =>
    handler.execute(
      new ReadStationRunningReplaysQuery(
        STATION.teamId.value,
        STATION.lineId.value,
        stationId,
        PERSON,
      ),
    );

  beforeEach(() => {
    memory = new InMemoryReplays();
    checks = new InMemoryChecks([], memory.replays);
    handler = new ReadStationRunningReplaysHandler(
      accessFor(memory, new FakeSuppliers()),
      memory.searchRepository,
      checks,
      memory.setRepository,
    );
  });

  it('reads nothing when the station replays nothing', async () => {
    expect(await read()).toEqual({ search: null, checks: [] });
  });

  it('reads a change test while its search runs, with what it was asked to replay', async () => {
    await memory.searchRepository.add(aSearch({ requestedBy: 'user_1' }));

    expect((await read()).search).toEqual({
      searchId: 'search_1',
      trigger: 'request',
      state: 'seeding',
      startedAt: NOW.toISOString(),
      requested: ['asked'],
      spent: { amount: 0, currency: 'USD' },
      ceiling: { amount: 100, currency: 'USD' },
      plan: {
        patternTasks: 0,
        otherTasks: 10,
        heldOutTasks: 3,
        repeats: 1,
        seedRepeats: 3,
        candidates: 6,
        // 10 runs of the live config 3 times, 6 candidates on the 7 searched, the 2 best on the 3 held out.
        runs: 78,
        expected: { amount: 62.678538, currency: 'USD' },
      },
      pattern: null,
    });
  });

  it('reads what a running search was asked to try after it started', async () => {
    const search = aSearch();
    await memory.searchRepository.add(
      search.ask(
        SearchAsk.of({
          id: CandidateId.of('ask_pattern'),
          name: CandidateName.searched('pattern-a'),
          hypothesis: Hypothesis.of('The agents keep skipping the CHANGELOG.'),
          requestedBy: null,
          from: search.askIteration,
        }),
      ),
    );

    expect((await read()).search?.requested).toEqual(['pattern-a']);
  });

  it('reads a replay check while its replay is queued or running, and not once it ended', async () => {
    const replay = aReplay();
    await memory.replayRepository.add(replay);
    checks.stored.set('check_1', aCheck());

    expect((await read()).checks).toEqual([
      {
        checkId: 'check_1',
        pullRequest: 42,
        commit: null,
        startedAt: NOW.toISOString(),
        plan: null,
      },
    ]);

    await memory.replayRepository.save(replay.stop(NOW, BY, 'search-ended'));

    expect((await read()).checks).toEqual([]);
  });

  it('reads what a replay check plans to replay, and the line’s ceiling, which its baseline shares (R7-5)', async () => {
    await memory.replayRepository.add(aReplay());
    await memory.setRepository.add(aSet(4));
    checks.stored.set('check_1', aCheck());

    expect((await read()).checks[0]?.plan).toEqual({
      tasks: 4,
      patternTasks: 0,
      repeats: 1,
      baselineRepeats: 3,
      ceiling: { amount: 10, currency: 'USD' },
    });
  });

  it('refuses a station the caller does not see', async () => {
    await expect(read('station_elsewhere')).rejects.toBeInstanceOf(
      ApplicationError,
    );
  });
});
