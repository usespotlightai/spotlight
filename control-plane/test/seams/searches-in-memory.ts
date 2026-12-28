// Searches for a better config of a station, for the oracles: started on the live config, with their replays in memory.
import { RecordSearchProgress } from '@replays/application/services/record-search-progress.service';
import {
  calibrationsFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aBudget,
  AGENT,
  aSearch,
  aSet,
  BY,
  candidateOf,
  later,
  NOW,
  replayedAs,
  replayFor,
  SEARCH_ID,
  searchRunIds,
  sha256,
} from '@replays/domain/replays.fake-spec';
import { regressionsOf } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayEndState } from '@replays/domain/value-objects/replay-state';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const SEED = ReplayId.of('replay_seed');

export const SET = aSet(10);

export const candidateNamed = (name: string): CandidateId =>
  CandidateId.of(`candidate_${name}`);

export const replayNamed = (name: string): ReplayId =>
  ReplayId.of(`replay_${name}`);

// Names the agent runs of a search in the order it asks for them.
export const agentRuns = (): (() => RunId) => {
  let next = 0;

  return () => {
    next += 1;

    return RunId.of(`agent_run_${next}`);
  };
};

export const ended = (
  search: Search,
  replayId: ReplayId,
  end: ReplayEndState,
  runIds: () => RunId,
  improved = false,
  spent = 1,
): Search =>
  search.recordReplayEndState(
    replayId,
    end,
    { spent: Money.of(spent, 'USD'), unpriced: 0 },
    later(1),
    runIds,
    improved,
  );

export const proposed = (search: Search, run: RunId, name: string): Search =>
  search.acceptProposal(
    run,
    {
      candidateId: candidateNamed(name),
      name: CandidateName.searched(name),
      replayId: replayNamed(name),
    },
    null,
  );

// The pattern shows on the first three tasks of the set.
export const PATTERN = PatternAim.of({
  code: '{"detector":"cost-outlier"}',
  shows: 'Runs cost more than they used to',
  gate: 'yes',
  tasks: SET.entries.slice(0, 3).map((each) => each.taskId),
  runs: [],
  lowersCost: true,
});

// A search that Spotlight asked for the pattern, before its seed is replayed.
export const patternSearch = (
  aim: PatternAim,
  gate: { readonly needed: number; readonly waitDays: number } | null = null,
  perIteration = 2,
  calibrates = false,
): Search =>
  Search.start({
    id: SEARCH_ID,
    calibrates,
    set: SET.snapshot,
    agent: AGENT,
    budget: aBudget({ iterations: 1, perIteration, ceiling: 1_000 }),
    objective: 'pattern',
    aim,
    gate,
    split: HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: SET.entries,
      hash: sha256,
      excluding: aim.tasks,
    }),
    seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
    trigger: 'request',
    requests: [],
    asks: [
      SearchAsk.of({
        id: CandidateId.of('ask_pattern'),
        name: CandidateName.searched('pattern'),
        hypothesis: Hypothesis.of('Runs cost more than they used to.'),
        requestedBy: null,
        from: 1,
      }),
    ],
    at: NOW,
    by: BY,
  });

// Its seed showed the pattern on its own tasks and on few others, so its agent runs.
export const reproduced = (search: Search, runIds: () => RunId): Search =>
  ended(search, SEED, 'finished', runIds).reproduced(
    { tasks: 3, shown: 6, scored: 6, otherShown: 1, otherScored: 14 },
    later(1),
    runIds,
  );

export const scoreOf = (
  candidateId: CandidateId,
  replayId: ReplayId,
  seed: boolean,
): SearchScores['seed'] => ({
  candidateId,
  replayId,
  seed,
  searchedGain: null,
  heldOutGain: null,
  searchedPairs: null,
  heldOutPairs: null,
  searchedSignificance: null,
  heldOutSignificance: null,
  regressions: regressionsOf(0, 0),
  heldOutReplayId: null,
  finished: true,
  searchScore: 0.5,
  searchInterval: null,
  searchScored: 7,
  searchedTasks: 7,
  heldOutTasks: 0,
  observability: null,
  heldOutScore: null,
  heldOutInterval: null,
  costPerRun: 1,
  costAgainstSeed: null,
  comparableCost: 1,
  spent: Money.of(1, 'USD'),
});

// Its one candidate cut the pattern and is held out; that replay is still to run.
export const holdingOut = (
  aim: PatternAim,
  gate: { readonly needed: number; readonly waitDays: number },
): Search => {
  const runIds = agentRuns();
  const run = RunId.of('agent_run_1');
  const searched = ended(
    proposed(reproduced(patternSearch(aim, gate), runIds), run, 'fix')
      .recordRunEnd(run, { failed: false, started: true }, later(1), runIds)
      .recordAgentSpend(run, ModelSpent.of([], 0), later(1), runIds),
    replayNamed('fix'),
    'finished',
    runIds,
    true,
  );

  return searched.heldOutFrom(
    {
      seed: scoreOf(searched.seed.candidateId, SEED, true),
      candidates: [scoreOf(candidateNamed('fix'), replayNamed('fix'), false)],
    },
    () => replayNamed('held out'),
    NOW,
    new Map([
      [
        candidateNamed('fix').value,
        { tasks: 3, seedRecurs: 3, candidateRecurs: 0 },
      ],
    ]),
  );
};

export const waitingForTasks = (
  aim: PatternAim,
  gate: { readonly needed: number; readonly waitDays: number },
): Search =>
  ended(
    holdingOut(aim, gate),
    replayNamed('held out'),
    'finished',
    agentRuns(),
    true,
  );

export interface Stored {
  readonly memory: InMemoryReplays;
  readonly suppliers: FakeSuppliers;
  readonly search: () => Search;
}

// Stores the search with its set, its seed and the candidates of these names.
export const stored = async (
  search: Search,
  names: readonly string[],
): Promise<Stored> => {
  const memory = new InMemoryReplays();

  await memory.setRepository.add(SET);
  await memory.searchRepository.add(search);
  memory.candidates.set(
    search.seed.candidateId.value,
    candidateOf('live', search.seed.candidateId.value),
  );

  for (const name of names) {
    memory.candidates.set(
      candidateNamed(name).value,
      candidateOf('searched', candidateNamed(name).value),
    );
  }

  return {
    memory,
    suppliers: new FakeSuppliers(),
    search: () => {
      const found = memory.searches.get(search.id.value);

      if (!found) {
        throw new Error('The search is gone');
      }

      return found;
    },
  };
};

export const recordingIn = (
  { memory, suppliers }: Stored,
  signals: SignalledReplays,
): RecordSearchProgress => {
  const calibrations = calibrationsFor(memory, suppliers);

  return new RecordSearchProgress(
    memory.searchRepository,
    memory.replayRepository,
    new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    ),
    calibrations,
    signals,
    new SearchThresholds(memory.setRepository, suppliers.lines, calibrations),
    IDS,
    CLOCK,
    TRANSACTION,
  );
};

// Puts in memory a replay of the whole set by the live config, or of the searched tasks by a candidate, whose runs ended as told; its runs are named after it.
export const ranToItsEnd = (
  { memory, search }: Stored,
  replayId: ReplayId,
  candidate: string | null,
  succeeds: (original: string) => boolean = () => true,
): void => {
  let next = 0;

  memory.replays.set(
    replayId.value,
    replayedAs(
      replayFor(
        SET,
        replayId.value,
        candidate === null
          ? search().seed.candidateId.value
          : candidateNamed(candidate).value,
        candidate === null ? null : search().split.searchedRuns,
        candidate === null,
        // Enough runs of the live config to tell when a candidate does worse on a task.
        candidate === null ? 3 : 1,
      ),
      (original) => (succeeds(original) ? 'completed' : 'failed'),
      1,
      'USD',
      undefined,
      () => {
        next += 1;

        return RunId.of(`${replayId.value}/${next}`);
      },
    ),
  );
};

// A search that ended with its one candidate picked, for a canary.
export const pickedSearch = ({
  id,
  candidateId,
  name,
  repicked = false,
}: {
  readonly id: string;
  readonly candidateId: CandidateId;
  readonly name: string;
  readonly repicked?: boolean;
}): Search => {
  const charged = { spent: Money.of(1, 'USD'), unpriced: 0 };
  const runIds = searchRunIds();
  const replayId = ReplayId.of(`replay_of_${name}`);
  let search = aSearch({ id })
    .recordReplayEndState(SEED, 'finished', charged, NOW, runIds, true)
    .acceptProposal(
      RunId.of('search_run_1'),
      { candidateId, name: CandidateName.searched(name), replayId },
      null,
    )
    .recordReplayEndState(
      replayId,
      'finished',
      charged,
      later(1),
      runIds,
      true,
    );

  while (search.activeRun) {
    const run = search.activeRun;

    search = search
      .recordRunEnd(run, { failed: false, started: true }, later(2), runIds)
      .recordAgentSpend(run, ModelSpent.of([], 0), later(2), runIds);
  }

  return search
    .heldOutFrom(
      { seed: scoreOf(search.seed.candidateId, SEED, true), candidates: [] },
      () => ReplayId.of('replay_held_out'),
      later(3),
    )
    .picked(
      {
        outcome: 'picked',
        candidateId,
        forCanary: true,
        ...(repicked ? { repicked } : {}),
      },
      later(4),
    );
};
