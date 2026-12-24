// Pattern searches that gate on new tasks: one that waits for them, and ones that finished undecided and gate again.
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aBudget,
  AGENT,
  BY,
  candidateOf,
  later,
  NOW,
  SEARCH_ID,
  searchRunIds,
  sha256,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { SeedCandidate } from '@replays/domain/value-objects/seed-candidate.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const SEED = ReplayId.of('replay_seed');
export const ASKED = CandidateId.of('candidate_asked');
export const GATE_SEED = 'gate_seed';
export const GATE_ASKED = 'gate_asked';
const SEARCHED = ReplayId.of('replay_asked');
const GATE = { needed: 3, waitDays: 21 };

const charge = { spent: Money.of(1, 'USD'), unpriced: 0 };

// It tested the change a person asked for, and its replay is still to end.
const searched = (set: ReplaySet, id = SEARCH_ID): Search => {
  const live = candidateOf('live');
  const runIds = searchRunIds();
  const aim = PatternAim.of({
    code: '{"detector":"cost-outlier"}',
    shows: 'Runs cost more than they used to',
    gate: 'yes',
    tasks: set.entries.slice(0, 3).map((each) => each.taskId),
    runs: [],
    lowersCost: true,
  });

  return Search.start({
    id,
    calibrates: false,
    set: set.snapshot,
    agent: AGENT,
    budget: aBudget({ iterations: 1 }),
    objective: 'pattern',
    aim,
    gate: GATE,
    split: HeldOutSplit.drawn({
      searchId: id,
      entries: set.entries,
      hash: sha256,
      excluding: aim.tasks,
    }),
    seed: {
      candidate: SeedCandidate.of({
        id: live.id,
        stationId: set.station.stationId,
        isLive: true,
        fingerprint: live.fingerprint,
      }),
      replayId: SEED,
    },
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
    .requestsTaken(() => SEARCHED, later(1), runIds);
};

// It could not decide the change on its own tasks, and waits for new ones after it finished.
export const finishedUndecided = (set: ReplaySet, id = SEARCH_ID): Search =>
  searched(set, id)
    .recordReplayEndState(
      SEARCHED,
      'stopped',
      charge,
      later(2),
      searchRunIds(),
      false,
    )
    .gateReopened(GATE, [ASKED], later(3));

// The same, once enough new tasks came: its gate replays them.
export const gatingAgain = (set: ReplaySet, id = SEARCH_ID): Search => {
  const ids = [GATE_SEED, GATE_ASKED];
  const tasks = set.entries.slice(0, 3).map((each, at) => ({
    taskId: TaskId.of(`task_new_${at}`),
    runId: each.runId,
    at: later(10 + at),
  }));

  return finishedUndecided(set, id)
    .gateTasksFound(tasks)
    .gatedOn(tasks, () => ReplayId.of(ids.shift() ?? 'none'), later(20));
};
