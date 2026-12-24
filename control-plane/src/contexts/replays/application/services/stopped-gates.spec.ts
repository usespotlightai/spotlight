import {
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import type {
  SearchNotice,
  StationNotice,
} from '@replays/application/ports/search-notices.port';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { DeleteSearches } from '@replays/application/services/delete-searches.service';
import { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
import {
  CLOCK,
  FakeSuppliers,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { StationSearchRequests } from '@replays/application/services/station-search-requests.service';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import { TurnOffSearches } from '@replays/application/services/turn-off-searches.service';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import {
  aBudget,
  AGENT,
  aSet,
  BY,
  candidateOf,
  later,
  NOW,
  replayFor,
  SEARCH_ID,
  searchRunIds,
  sha256,
} from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const SEED = ReplayId.of('replay_seed');
const ASKED = CandidateId.of('candidate_asked');
const SEARCHED = ReplayId.of('replay_asked');
const GATE_SEED = 'gate_seed';
const GATE_ASKED = 'gate_asked';
const GATE = { needed: 3, waitDays: 21 };

const set = aSet(10);

const aim = PatternAim.of({
  code: '{"detector":"cost-outlier"}',
  shows: 'Runs cost more than they used to',
  gate: 'yes',
  tasks: set.entries.slice(0, 3).map((each) => each.taskId),
  runs: [],
  lowersCost: true,
});

// It tested the change a person asked for, could not decide it on its own tasks, and waits for new ones.
const finishedUndecided = (): Search => {
  const runIds = searchRunIds();
  const charge = { spent: Money.of(1, 'USD'), unpriced: 0 };

  return Search.start({
    id: SEARCH_ID,
    calibrates: false,
    set: set.snapshot,
    agent: AGENT,
    budget: aBudget({ iterations: 1 }),
    objective: 'pattern',
    aim,
    gate: GATE,
    split: HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: set.entries,
      hash: sha256,
      excluding: aim.tasks,
    }),
    seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
    trigger: 'request',
    requests: [
      SearchRequest.of({
        candidateId: ASKED,
        name: CandidateName.searched('asked'),
        requestedBy: UserId.of('user_asking'),
      }),
    ],
    asks: [],
    at: NOW,
    by: BY,
  })
    .recordReplayEndState(SEED, 'finished', charge, NOW, runIds, true)
    .reproduced(
      { tasks: 3, shown: 6, scored: 6, otherShown: 1, otherScored: 14 },
      later(1),
      runIds,
    )
    .requestsTaken(() => SEARCHED, later(1), runIds)
    .recordReplayEndState(SEARCHED, 'stopped', charge, later(2), runIds, false)
    .gateReopened(GATE, [ASKED], later(3));
};

const NEW_TASKS = set.entries.slice(0, 3).map((each, at) => ({
  taskId: TaskId.of(`task_new_${at}`),
  runId: each.runId,
  at: later(10 + at),
}));

const replaying = (): Search => {
  const ids = [GATE_SEED, GATE_ASKED];

  return finishedUndecided()
    .gateTasksFound(NEW_TASKS)
    .gatedOn(NEW_TASKS, () => ReplayId.of(ids.shift() ?? 'none'), later(20));
};

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let noticed: SearchNotice[];
let advised: StationNotice[];

const theSearch = (): Search => {
  const search = memory.searches.get(SEARCH_ID.value);

  if (!search) {
    throw new Error('The search is gone');
  }

  return search;
};

const requests = () =>
  new StationSearchRequests(
    partial<StationChangeTests>({}),
    memory.searchRepository,
    new InMemoryConfigPullRequests(),
    partial<CanaryRepository>({}),
    memory.candidateRepository,
    CLOCK,
    TRANSACTION,
  );

const WAYS: Readonly<
  Record<string, { readonly why: string; readonly stop: () => Promise<void> }>
> = {
  'searches are turned off': {
    why: 'turned-off',
    stop: async () => {
      const live = suppliers.configs.live.bind(suppliers.configs);

      suppliers.configs.live = async (lineId, stationId) => {
        const read = await live(lineId, stationId);

        return read && { ...read, search: null };
      };
      await new TurnOffSearches(
        memory.searchRepository,
        suppliers.configs,
        TRANSACTION,
        CLOCK,
      ).lineChanged(set.station.lineId);
    },
  },
  'the request is withdrawn': {
    why: 'requested',
    stop: () =>
      requests().withdraw({
        workspaceId: theSearch().workspaceId.value,
        stationId: set.station.stationId.value,
        names: ['asked'],
      }),
  },
  'another judge is set': {
    why: 'judge-changed',
    stop: () =>
      new StopReplaysOfChangedJudge(
        memory.replayRepository,
        memory.searchRepository,
        judgesReading(() => ({
          status: 'set',
          judge: TeamJudge.of({
            harness: 'claude-code',
            profile: 'careful',
            model: 'claude-sonnet-5-5',
            effort: 'high',
          }),
          profile: A_JUDGE_PROFILE,
        })),
        TRANSACTION,
        CLOCK,
      ).judgeChanged(set.station.teamId),
  },
  'the station leaves': {
    why: 'station-gone',
    stop: () =>
      new DeleteSearches(
        memory.searchRepository,
        suppliers.dispatch,
        CLOCK,
        TRANSACTION,
      ).stationGone(set.id),
  },
};

const kept = async (search: Search): Promise<void> => {
  search.pullEvents();
  await memory.setRepository.add(set);
  await memory.searchRepository.add(search);
  memory.replays.set(
    SEED.value,
    replayFor(set, SEED.value, search.seed.candidateId.value, null, true),
  );
};

beforeEach(() => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  noticed = [];
  advised = [];
});

describe('a finished search whose gate reopened', () => {
  it.each(Object.entries(WAYS))(
    'stays finished when %s, whether its gate waits for tasks or replays them',
    async (_way, { why, stop }) => {
      for (const search of [finishedUndecided(), replaying()]) {
        memory = new InMemoryReplays();
        await kept(search);
        await stop();

        expect(theSearch().current).toBe('finished');
        expect(theSearch().gateStoppedFor).toBe(why);
        expect(theSearch().pick).toMatchObject({ outcome: 'declined' });
        expect(memory.events.some((each) => each instanceof SearchEnded)).toBe(
          false,
        );
        expect(
          await requests().progress({
            workspaceId: search.workspaceId.value,
            stationId: set.station.stationId.value,
            name: 'asked',
          }),
        ).toMatchObject({ state: 'ended' });
      }
    },
  );

  it('cancels the replays its gate had not finished, once it is stopped', async () => {
    await kept(replaying());
    for (const id of [GATE_SEED, GATE_ASKED]) {
      memory.replays.set(id, replayFor(set, id, ASKED.value, null));
    }

    const cancelling = new CancelSearch(
      memory.searchRepository,
      memory.replayRepository,
      suppliers.dispatch,
      CLOCK,
      TRANSACTION,
    );
    const settled = new SearchGateSettled(SEARCH_ID, theSearch().workspaceId);
    const states = () =>
      [GATE_SEED, GATE_ASKED].map((id) => memory.replays.get(id)?.current);

    await cancelling.gateSettled(settled);

    expect(states()).not.toContain('stopped');

    await memory.searchRepository.save(theSearch().turnOff(later(30)));
    await cancelling.gateSettled(settled);

    expect(states()).toEqual(['stopped', 'stopped']);
  });

  it('tells the person who asked why it stopped, not that too few tasks came', async () => {
    await kept(finishedUndecided().turnOff(later(30)));

    const noticing = new NoticeSearchResults(
      memory.searchRepository,
      new InMemoryConfigPullRequests(),
      memory.candidateRepository,
      memory.replayRepository,
      new SetHealths(
        suppliers.configs,
        memory.replayRepository,
        memory.candidateRepository,
      ),
      new SearchFindings(suppliers.trialableRuns),
      suppliers.lines,
      {
        notify: async (notice) => {
          noticed.push(notice);
        },
        advise: async (notice) => {
          advised.push(notice);
        },
      },
      { caveatAt: async () => null },
    );
    const declined = new SearchPickDeclined(
      SEARCH_ID,
      theSearch().workspaceId,
      'inconclusive',
    );

    await noticing.requestersOfDecline(declined);
    await noticing.pickDeclined(declined);

    expect(noticed).toHaveLength(1);
    expect(noticed[0]?.headline).toBe(
      'The search of the Build station stopped before a result',
    );
    expect(noticed[0]?.points[0]).toBe(
      'A person turned off search for the station.',
    );
    expect(advised).toEqual([]);
  });
});
