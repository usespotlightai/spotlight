// What becomes of the runs of a search once it ends, whenever the news of that is heard.
//
//   its agent works, a person stops it, nobody hears  // → the next look stops the agent
//   two servers look while the news is heard          // → each run is cancelled once
//   its seed still measures the station               // → the seed's runs go on
//   a person stops it, its replay is at its ceiling   // → that replay's runs stop too
import type { StationTrialsPort } from '@replays/application/ports/station-trials.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import type { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import type { DispatchSearchIteration } from '@replays/application/services/dispatch-search-iteration.service';
import type { HoldOutSearch } from '@replays/application/services/hold-out-search.service';
import { ReplayRunDispatch } from '@replays/application/services/replay-run-dispatch.service';
import {
  InMemoryReplayRunDecisions,
  signalsShowing,
} from '@replays/application/services/replays.fake-spec';
import { SearchRunDispatch } from '@replays/application/services/search-run-dispatch.service';
import { ReplayRunDecision } from '@replays/domain/aggregates/replay-run-decision.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import {
  ASKED,
  GATE_ASKED,
  GATE_SEED,
  gatingAgain,
} from '@replays/domain/reopened-gates.fake-spec';
import {
  aBudget,
  AGENT,
  BY,
  candidateOf,
  FINGERPRINT,
  NOW,
  replayFor,
  SEARCH_ID,
  sha256,
  slots,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaysRequester } from '@replays/domain/value-objects/replays-requester.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { Runs as ReplaysRuns } from '@replays/infrastructure/acl/runs.adapter';
import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import { Runs } from '@runs/application/services/runs.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { storedAndRead } from './run-lives';
import {
  agentRuns,
  candidateNamed,
  ended,
  PATTERN,
  patternSearch,
  proposed,
  ranToItsEnd,
  recordingIn,
  replayNamed,
  reproduced,
  SEED,
  SET,
  stored,
} from './searches-in-memory';

const STANDINGS = [
  'not queued yet',
  'queued',
  'claimed',
  'asked to stop',
  'ended',
] as const;

type Standing = (typeof STANDINGS)[number] | 'cancelled';

const LIVE: readonly Standing[] = ['queued', 'claimed'];

const AGENT_RUN = RunId.of('agent_run_1');

const REPLAY_RUNS = [RunId.of('replay_run_1'), RunId.of('replay_run_2')];

interface Going {
  readonly search: () => Search;
  // Its agent has a run.
  readonly agent: boolean;
  // Its replay whose runs go on, and the candidate it tries; null for the live config.
  readonly replaying: 'seed' | 'candidate' | 'gate' | null;
  // That replay reached its ceiling with its runs going: the search heard of it, or not yet.
  readonly atCeiling?: 'heard' | 'unheard';
  // Nobody asked for it, so it gives way to the search of a pattern.
  readonly scheduled?: true;
}

const calibrating = (): Search => patternSearch(PATTERN, null, 2, true);

const researching = (): Search =>
  reproduced(patternSearch(PATTERN), agentRuns());

const askNamed = (name: string, from: number): SearchAsk =>
  SearchAsk.of({
    id: CandidateId.of(`ask_${name}`),
    name: CandidateName.searched(name),
    hypothesis: Hypothesis.of('Runs fail more than they used to.'),
    requestedBy: null,
    from,
  });

const sampled = (
  trigger: 'request' | 'schedule',
  asks: readonly SearchAsk[],
  calibrates = false,
): Search =>
  Search.start({
    id: SEARCH_ID,
    calibrates,
    set: SET.snapshot,
    agent: AGENT,
    budget: aBudget({ iterations: 3, ceiling: 1_000 }),
    objective: 'success',
    aim: null,
    gate: null,
    split: HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: SET.entries,
      hash: sha256,
      excluding: [],
    }),
    seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
    trigger,
    requests: [],
    asks,
    at: NOW,
    by: BY,
  });

// A search that a pattern asked for, and that others may still join.
const joinable = (): Search => sampled('request', [askNamed('pattern', 1)]);

// A search nobody asked for, which gives the station to a pattern's search.
const scheduled = (calibrates: boolean): Search =>
  sampled('schedule', [], calibrates);

const seedAtCeiling = (search: Search): Search =>
  ended(search, SEED, 'ceiling-reached', agentRuns());

const candidateAtCeiling = (search: Search): Search =>
  ended(
    proposed(ended(search, SEED, 'finished', agentRuns()), AGENT_RUN, 'fix'),
    replayNamed('fix'),
    'ceiling-reached',
    agentRuns(),
  );

const GOING: Readonly<Record<string, Going>> = {
  'its seed is replayed': {
    search: () => patternSearch(PATTERN),
    agent: false,
    replaying: 'seed',
  },
  'its seed is replayed and measures the station': {
    search: calibrating,
    agent: false,
    replaying: 'seed',
  },
  'its agent works and all its replays ended': {
    search: researching,
    agent: true,
    replaying: null,
  },
  'its agent works beside the replay of a candidate': {
    search: () => proposed(researching(), AGENT_RUN, 'fix'),
    agent: true,
    replaying: 'candidate',
  },
  'its agent works and its seed is at its ceiling': {
    search: () => seedAtCeiling(joinable()),
    agent: true,
    replaying: 'seed',
    atCeiling: 'heard',
  },
  'its agent works and the replay of a candidate is at its ceiling': {
    search: () => candidateAtCeiling(joinable()),
    agent: true,
    replaying: 'candidate',
    atCeiling: 'heard',
  },
  'nobody asked for it, its agent works and its seed is at its ceiling': {
    search: () => seedAtCeiling(scheduled(false)),
    agent: true,
    replaying: 'seed',
    atCeiling: 'heard',
    scheduled: true,
  },
  'nobody asked for it, its agent works and its seed measured the station up to its ceiling':
    {
      search: () => seedAtCeiling(scheduled(true)),
      agent: true,
      replaying: 'seed',
      atCeiling: 'heard',
      scheduled: true,
    },
  'nobody asked for it, its seed measured the station, and the replay of a candidate is at its ceiling':
    {
      search: () => candidateAtCeiling(scheduled(true)),
      agent: true,
      replaying: 'candidate',
      atCeiling: 'heard',
      scheduled: true,
    },
  'its seed measures the station and is at its ceiling, unheard': {
    search: calibrating,
    agent: false,
    replaying: 'seed',
    atCeiling: 'unheard',
  },
  'it finished, and a replay of its reopened gate is at its ceiling': {
    search: () =>
      ended(
        gatingAgain(SET),
        ReplayId.of(GATE_SEED),
        'ceiling-reached',
        agentRuns(),
      ),
    agent: false,
    replaying: 'gate',
    atCeiling: 'heard',
  },
};

const DAY_MS = 24 * 60 * 60_000;

// A gate reopens long after its search ended.
const endedAt = (going: string): Date =>
  new Date(
    NOW.getTime() + (GOING[going].replaying === 'gate' ? 3 * DAY_MS : 0),
  );

const read = (search: Search, shown: number, scored: number): Search =>
  search.reproduced(
    {
      tasks: Math.min(3, scored),
      shown,
      scored,
      otherShown: 0,
      otherScored: 0,
    },
    NOW,
    agentRuns(),
  );

const WITHDRAWN = 'no pattern waits for it any more';

const JOINED = 'its pattern waits no more, but another just started to';

const REPLACED = 'the search of a pattern takes its place';

const ENDS: Readonly<Record<string, (search: Search, at: Date) => Search>> = {
  'a person stops it': (search, at) => search.stop(at, BY),
  'its searches are turned off': (search, at) => search.turnOff(at),
  [WITHDRAWN]: (search, at) => search.withdrawn(['pattern', 'asked'], at, BY),
  [JOINED]: (search, at) =>
    search
      .ask(askNamed('other', search.askIteration))
      .withdrawn(['pattern'], at, BY),
  [REPLACED]: (search, at) => search.supersededByPattern(at),
  'its station leaves the line': (search, at) => search.stationLeft(at),
  'its seed shows too little of the pattern': (search) => read(search, 1, 6),
  'its seed measures nothing of the pattern': (search) => read(search, 0, 0),
};

const READ_OFF_THE_SEED = [
  'its seed shows too little of the pattern',
  'its seed measures nothing of the pattern',
];

const DIED =
  'its end is heard before, but the server dies once its replay stopped';

const NEWS = [
  'nobody hears',
  'its end is heard before',
  DIED,
  'all is heard before',
  'all is heard meanwhile',
  'all is heard after',
] as const;

interface History {
  readonly going: string;
  readonly agent: Standing | null;
  readonly runs: readonly Standing[];
  readonly end: string;
  // When the news is heard, against the next look at the search.
  readonly news: (typeof NEWS)[number];
  readonly servers: 1 | 2;
  readonly look: 'soon' | 'a day later';
  // The first cancellation meets an error once its run is to be told, and all news comes again.
  readonly fails: boolean;
}

interface After {
  readonly agent: Standing | null;
  readonly runs: readonly Standing[];
}

// Wanted no more: only then do the runs of a replay at its ceiling stop too.
const WANTED_NO_MORE = [
  'a person stops it',
  'its searches are turned off',
  WITHDRAWN,
  REPLACED,
];

const keepsItsSeed = ({ going, end }: History): boolean =>
  going.startsWith('its seed') &&
  going.includes('measures the station') &&
  READ_OFF_THE_SEED.includes(end);

const endsOf = ({
  agent,
  replaying,
  atCeiling,
  scheduled: unasked,
}: Going): readonly string[] =>
  Object.keys(ENDS).filter((end) => {
    if (end === REPLACED) {
      return unasked;
    }
    if (unasked && (end === WITHDRAWN || end === JOINED)) {
      return false;
    }
    if (READ_OFF_THE_SEED.includes(end)) {
      return !agent && replaying !== 'gate';
    }

    return end === JOINED
      ? agent && atCeiling !== undefined
      : end !== WITHDRAWN || atCeiling !== undefined;
  });

const pairsOf = ({
  replaying,
  atCeiling,
}: Going): readonly (readonly Standing[])[] =>
  replaying
    ? STANDINGS.flatMap((one, at) =>
        (atCeiling ? STANDINGS.slice(at) : STANDINGS).map((other) => [
          one,
          other,
        ]),
      )
    : [[]];

const agentsOf = ({ agent, atCeiling }: Going): readonly (Standing | null)[] =>
  agent ? (atCeiling ? ['claimed'] : STANDINGS) : [null];

const histories = Object.entries(GOING).flatMap(([going, begun]) =>
  endsOf(begun).flatMap((end) =>
    agentsOf(begun).flatMap((agent) =>
      pairsOf(begun).flatMap((runs) =>
        // A replay at its ceiling is not stopped, so no server dies after that.
        NEWS.filter((news) => !begun.atCeiling || news !== DIED).flatMap(
          (news) =>
            (
              [
                [1, 'soon', false],
                [1, 'a day later', false],
                [1, 'soon', true],
                [2, 'soon', false],
                ...(begun.atCeiling
                  ? []
                  : ([[2, 'a day later', false]] as const)),
              ] as const
            ).map(([servers, look, fails]): History => ({
              going,
              agent,
              runs,
              end,
              news,
              servers,
              look,
              fails,
            })),
        ),
      ),
    ),
  ),
);

const stoppedFrom = (standing: Standing): Standing =>
  standing === 'queued'
    ? 'cancelled'
    : standing === 'claimed'
      ? 'asked to stop'
      : standing;

const runOf = (id: RunId, requester: ReplaysRequester): Run =>
  Run.enqueue({
    id,
    workspaceId: SET.workspaceId,
    harness: HarnessId.of('claude-code'),
    ...orderedFor.isolated(id.value),
    workingCopy: null,
    requester: RunRequester.of({
      ...requester.encoded(),
      team: SET.station.teamId,
    }),
    now: NOW,
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the queue.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    }),
  });

const RUNNER = RunnerId.of('runner_1');

const standingAs = (queued: Run, standing: Standing): Run => {
  if (standing === 'queued') {
    return queued;
  }

  const claimed = queued.claim(claimer(RUNNER, queued.workspaceId.value), NOW);

  switch (standing) {
    case 'asked to stop':
      return claimed.requestStop(NOW);
    case 'ended':
      return claimed.complete(
        RUNNER,
        RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
        HandoverReport.none(),
        NOW,
      );
    case 'claimed':
    case 'cancelled':
    case 'not queued yet':
      return claimed;
  }
};

const standingOf = (run: Run | undefined): Standing => {
  if (!run) {
    return 'not queued yet';
  }

  switch (run.state) {
    case 'queued':
    case 'cancelled':
      return run.state;
    case 'claimed':
      return run.stopRequested ? 'asked to stop' : 'claimed';
    case 'completed':
    case 'failed':
    case 'suspended':
      return 'ended';
  }
};

const BUSY = 'The database is busy';

// The runs, kept as the database keeps them: a write over one that changed since it was read is refused.
const runsInMemory = (fails: boolean) => {
  let failing = fails;
  const kept = new Map<string, Run>();
  const cancels: string[] = [];

  return {
    kept,
    cancels,
    repository: partial<RunRepository>({
      findById: async (id) => {
        if (failing) {
          failing = false;
          throw new Error(BUSY);
        }

        return kept.get(id.value) ?? null;
      },
      save: async (run) => {
        if (kept.get(run.id.value)?.version !== run.version) {
          throw new RunVersionConflictError(run.id.value);
        }
        cancels.push(
          ...run
            .pullEvents()
            .filter((each) =>
              ['run.cancelled', 'run.stop-requested'].includes(each.kind),
            )
            .map(() => run.id.value),
        );
        kept.set(run.id.value, storedAndRead(run, run.version + 1));
      },
    }),
    facts: partial<RunFactsPort>({
      of: async (ids: readonly RunId[]) =>
        ids.flatMap((id) => {
          const run = kept.get(id.value);

          return run
            ? [
                partial<Awaited<ReturnType<RunFactsPort['of']>>[number]>({
                  runId: id,
                  requester: {
                    owner: run.requester.owner.value,
                    kind: run.requester.kind,
                    id: run.requester.id,
                    token: run.requester.token,
                    team: SET.station.teamId.value,
                  },
                  state: run.state,
                  askedAPerson: run.askedAPerson,
                  started: run.hasStarted,
                  queuedAt: run.queuedAt,
                  endedAt: run.endedAt,
                }),
              ]
            : [];
        }),
    }),
  };
};

// One transaction at a time, as a replay is locked while it changes.
const inTurn = () => {
  let last: Promise<unknown> = Promise.resolve();

  return {
    inTransaction: <T,>(work: () => Promise<T>): Promise<T> => {
      const next = last.then(work);

      last = next.catch(() => {});

      return next;
    },
  };
};

oracleProperty({
  id: 'search-stops',
  law: {
    statement:
      'After a search ended, no run of it goes on after the next look at it, whether the news of its end is heard before, meanwhile, later or never: a queued run of its agent or of its replays is cancelled, and one that a runner has is asked to stop. Each is cancelled once, also when two servers look while the news is heard. A run that ended already, or was asked to stop already, stays as it was, and one that was not queued yet never is. A replay that reached its ceiling lets its runs finish, and only when nobody wants its search any more are they stopped the same way: a person stopped it, no pattern waits for it, its searches were turned off, or the search of a pattern took its place; that holds for the reopened gate of a finished search too. The runs of a seed that measured the station are stopped too, as no judge reads a run that ends after the ceiling. A search that another pattern just started to wait for goes on with all its runs. A seed that still measures the station runs on, all its runs as they were. When an error comes between, the news that comes again stops what is left. With one bound: a search that ended a day ago, with no replay left to end, is not looked at for its agent or for runs at a ceiling, and then only the news stops them.',
    authority:
      "cancel-search.service.ts, at stop: 'The news of the stop cancels its runs too, but may wait behind much other news.' search.aggregate.ts, at runToCancel: 'The agent run that the end of the search left going.' search-stop-reason.ts, at WANTED_NO_MORE: 'Nobody waits for its result any more: a person stopped it, or Spotlight withdrew it as no pattern waits for it (both are kept as requested), its searches were turned off, or the search of a pattern took its place.' At keepsReplay: 'A calibrating seed its pattern’s reading cut short runs on as the station’s calibration.' search-reconciliation.ts, at AGENT_LEFT_MS: 'A stop reaches an agent run within minutes, or its runner no longer obeys: looking on for ever would help nobody.'",
    limits:
      'One agent run and two runs of one replay. That the query of the database finds these searches is in replay-searches.e2e-spec.ts, and two paths at once on the database in replay-search-stalls.e2e-spec.ts. An error in the middle of a cancellation is tried with one server that looks soon. At a ceiling the agent of the search is one that a runner has. That a run cancelled there still costs what it spent is in search-flow.spec.ts.',
  },
  owns: [
    'src/contexts/replays/application/services/advance-searches.service.ts#AdvanceSearches.advance',
    'src/contexts/replays/application/services/cancel-search.service.ts#CancelSearch',
    'src/contexts/replays/application/services/cancel-replay-runs.service.ts#CancelReplayRuns.ofReplay',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.runToCancel',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.runsToCancel',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.runsToCancelIn',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.wantedNoMore',
    'src/contexts/replays/domain/services/search-reconciliation.ts#agentsLeftSince',
  ],
  histories,
  label: ({ going, agent, runs, end, news, servers, look, fails }) =>
    `${going} (${[agent, ...runs].filter(Boolean).join(', ')}); ${end}; ${news}; ${servers} looking ${look}${fails ? '; an error comes between' : ''}`,
  model: (
    history,
  ): {
    readonly looked: After | null;
    readonly heard: After;
    readonly cancels: number;
  } => {
    const { going, agent, runs, end, news, look, fails } = history;
    const { atCeiling } = GOING[going];
    const before: After = { agent, runs };
    const runsStop = atCeiling
      ? WANTED_NO_MORE.includes(end)
      : !keepsItsSeed(history);
    const stopped: After =
      end === JOINED
        ? before
        : {
            agent: agent && stoppedFrom(agent),
            runs: runsStop ? runs.map(stoppedFrom) : runs,
          };
    const unseen =
      look === 'a day later' &&
      (runs.length === 0 || atCeiling === 'heard') &&
      (news === 'nobody hears' || news === 'all is heard after');
    const heard = unseen && news === 'nobody hears' ? before : stopped;
    const standings = ({ agent: its, runs: all }: After) => [its, ...all];

    return {
      looked: fails ? null : unseen ? before : stopped,
      heard,
      cancels: standings(before).filter(
        (each, at) =>
          each && LIVE.includes(each) && each !== standings(heard)[at],
      ).length,
    };
  },
  driver: noting(async (history: History, observe) => {
    const { going, agent, runs, end, news, servers, look, fails } = history;
    const { search: begun, replaying, atCeiling } = GOING[going];
    const at = endedAt(going);
    let search = begun();

    if (agent && agent !== 'not queued yet') {
      search = search.queueRun(AGENT_RUN);
    }

    const kept = await stored(search, ['fix']);
    const { memory } = kept;
    const inMemory = runsInMemory(fails);
    const decisions = new InMemoryReplayRunDecisions();
    const replayId = {
      seed: SEED,
      candidate: replayNamed('fix'),
      gate: ReplayId.of(GATE_SEED),
    }[replaying ?? 'seed'];
    const keep = (id: RunId, by: ReplaysRequester, as: Standing): void => {
      if (as !== 'not queued yet') {
        const run = standingAs(runOf(id, by), as);

        run.pullEvents();
        inMemory.kept.set(id.value, storedAndRead(run));
      }
    };

    if (replaying !== 'seed') {
      ranToItsEnd(kept, SEED, null);
    }
    if (agent) {
      keep(AGENT_RUN, ReplaysRequester.searchIteration(SEARCH_ID, 1), agent);
    }
    if (replaying) {
      const live = replaying === 'seed';
      const tried = replaying === 'gate' ? ASKED : candidateNamed('fix');
      const ids = [...REPLAY_RUNS];
      let replay = replayFor(
        SET,
        replayId.value,
        live ? search.seed.candidateId.value : tried.value,
        replaying === 'candidate' ? search.split.searchedRuns : null,
        live,
      ).reserving(
        slots(REPLAY_RUNS.length),
        () => ids.shift() ?? RunId.of('replay_run_beyond'),
        NOW,
      );

      for (const [at, id] of REPLAY_RUNS.entries()) {
        const standing = runs[at];

        if (standing !== 'not queued yet') {
          replay = replay.confirm(id, FINGERPRINT, NOW);
          await decisions.add(
            ReplayRunDecision.decidedToQueue(id, {
              workspaceId: replay.workspaceId,
              teamId: replay.teamId,
              replayId,
            }),
          );
        }
        keep(id, ReplaysRequester.replayOf(id), standing);
      }
      if (atCeiling) {
        replay = replay.spentSoFarAt(
          Money.of(100, 'USD'),
          Money.of(1, 'USD'),
          NOW,
        );
      }
      replay.pullEvents();
      memory.replays.set(replayId.value, replay);
    }

    const clock = {
      now: () => new Date(at.getTime() + (look === 'soon' ? 0 : DAY_MS)),
      sleep: async () => {},
    };
    const replaysRuns = new ReplaysRuns(
      new Runs(
        inMemory.repository,
        { sha256: (text) => text },
        clock,
        partial<HeldHarnessKeys>({}),
        partial<QueuedRunStores>({}),
      ),
      inMemory.facts,
      partial({}),
      partial({}),
      partial({}),
    );
    const searchRuns = new SearchRunDispatch(replaysRuns, kept.suppliers.lines);
    const cancellingRuns = new CancelReplayRuns(
      new ReplayRunDispatch(
        decisions,
        memory.replayRepository,
        partial<StationTrialsPort>({ withdraw: async () => {} }),
        replaysRuns,
        partial<CorrectedAtTheirAsk>({}),
      ),
    );
    const transaction = inTurn();
    const cancellingThrough = (
      runsOfReplays: Pick<CancelReplayRuns, 'ofReplay'>,
    ): CancelSearch =>
      new CancelSearch(
        memory.searchRepository,
        memory.replayRepository,
        searchRuns,
        runsOfReplays,
        clock,
        transaction,
      );
    const cancelling = cancellingThrough(cancellingRuns);
    const failures: unknown[] = [];
    const looking = new AdvanceSearches(
      memory.searchRepository,
      memory.replayRepository,
      searchRuns,
      partial<DispatchSearchIteration>({}),
      partial<HoldOutSearch>({}),
      recordingIn(kept, signalsShowing(new Set())),
      { held: async () => {} },
      cancelling,
      clock,
      partial<LoggerPort>({
        warn: (about: { readonly err: unknown }) => {
          failures.push(about.err);
        },
      }),
    );
    const told: DomainEvent[] = [];
    const heard = async (by: CancelSearch, event: DomainEvent) => {
      if (event instanceof SearchEnded) {
        await by.ended(event);
      } else if (event instanceof SearchGateSettled) {
        await by.gateSettled(event);
      } else if (event instanceof ReplayStopped) {
        await cancellingRuns.stopped(event);
      }
    };
    // all: also the news that hearing the first news makes.
    const hear = async (by: CancelSearch, all: boolean): Promise<void> => {
      for (
        let events = memory.events.splice(0);
        events.length > 0;
        events = memory.events.splice(0)
      ) {
        told.push(...events);
        for (const event of events) {
          await heard(by, event).catch((error: unknown) => {
            failures.push(error);
          });
        }
        if (!all) {
          told.push(...memory.events.splice(0));
        }
      }
    };
    const now = (): After => ({
      agent: agent && standingOf(inMemory.kept.get(AGENT_RUN.value)),
      runs: runs.map((_, at) =>
        standingOf(inMemory.kept.get(REPLAY_RUNS[at].value)),
      ),
    });

    memory.events.splice(0);
    const over = ENDS[end](search, at);

    await memory.searchRepository.save(
      // The other replay of the gate, which kept it open, was stopped with it.
      replaying === 'gate'
        ? ended(over, ReplayId.of(GATE_ASKED), 'stopped', agentRuns())
        : over,
    );

    switch (news) {
      case 'its end is heard before':
        await hear(cancelling, false);
        break;
      case DIED:
        await hear(cancellingThrough({ ofReplay: async () => {} }), false);
        break;
      case 'all is heard before':
        await hear(cancelling, true);
        break;
      case 'nobody hears':
      case 'all is heard meanwhile':
      case 'all is heard after':
        break;
    }
    await Promise.all([
      ...Array.from({ length: servers }, () => looking.processDue()),
      ...(news === 'all is heard meanwhile' ? [hear(cancelling, true)] : []),
    ]);
    observe('looked', fails ? null : now());

    if (fails) {
      await hear(cancelling, true);
      for (const event of told) {
        await heard(cancelling, event);
      }
    }

    if (news === 'all is heard after') {
      await hear(cancelling, true);
    }
    observe('heard', now());
    observe('cancels', inMemory.cancels.length);

    const unforeseen = failures
      .map(String)
      .filter((each) => !fails || each !== `Error: ${BUSY}`);

    if (unforeseen.length > 0) {
      throw new Error(unforeseen.join('; '));
    }
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'looked',
      'no run goes on after the next look',
      seen(observations, 'looked'),
      expected.looked,
    ) ??
    differs(
      'heard',
      'the news stops what was left',
      seen(observations, 'heard'),
      expected.heard,
    ) ??
    differs(
      'cancels',
      'each run is cancelled once',
      seen(observations, 'cancels'),
      expected.cancels,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is stopped',
      law: 'no run goes on after the next look',
      history: { enumerated: 0 },
      corrupt: saying('looked', { agent: null, runs: ['queued', 'queued'] }),
    },
    {
      name: 'the news stops nothing',
      law: 'the news stops what was left',
      history: { enumerated: 0 },
      corrupt: saying('heard', { agent: null, runs: ['queued', 'queued'] }),
    },
    {
      name: 'a run is cancelled twice',
      law: 'each run is cancelled once',
      history: { enumerated: 0 },
      corrupt: saying('cancels', 7),
    },
  ],
});
