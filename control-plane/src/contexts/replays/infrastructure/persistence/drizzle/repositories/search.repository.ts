import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchInProgressError } from '@replays/domain/exceptions/search-in-progress.error';
import { SearchVersionConflictError } from '@replays/domain/exceptions/search-version-conflict.error';
import { SEARCH_ITERATION_LIFECYCLE } from '@replays/domain/lifecycles/search-iteration.lifecycle';
import { SEARCH_LIFECYCLE } from '@replays/domain/lifecycles/search.lifecycle';
import type {
  SearchRepository,
  SearchScope,
} from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { isReplayEndState } from '@replays/domain/value-objects/replay-state';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import {
  type GateTask,
  SearchGate,
} from '@replays/domain/value-objects/search-gate.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchIteration } from '@replays/domain/value-objects/search-iteration.vo';
import { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import { DrizzleSearchJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/search-judge-spends.ledger';
import { searchIterationWorkOf } from '@replays/infrastructure/persistence/drizzle/mappers/search-iteration-work.mapper';
import {
  pickOf,
  storedPick,
} from '@replays/infrastructure/persistence/drizzle/mappers/search-pick.mapper';
import { searchStageOf } from '@replays/infrastructure/persistence/drizzle/mappers/search-stage.mapper';
import {
  aimOf,
  storedAim,
} from '@replays/infrastructure/persistence/drizzle/pattern-aim.mapper';
import {
  replay,
  replayEntry,
  replaySearch,
  replaySearchIteration,
  type StoredFailureCause,
  type StoredReflectedTask,
  type StoredSearchReplay,
  type StoredGateTask,
  type StoredSearchGate,
  type StoredSearchAsk,
  type StoredSearchRequest,
  type StoredSplitEntry,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  optionalModelSpentOf,
  optionalStoredSpent,
} from '@replays/infrastructure/persistence/drizzle/stored-model-spent';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

const ACTIVE_AT_STATION = 'replay_search_active_idx';

type SearchRow = typeof replaySearch.$inferSelect;

type IterationRow = typeof replaySearchIteration.$inferSelect;

const active = eq(replaySearch.active, true);

// A finished search that has yet to pick, whose gate may have reopened.
const unpickedGate = and(
  eq(replaySearch.state, 'finished'),
  isNull(replaySearch.pick),
  isNotNull(replaySearch.gate),
);

const withinScope = (scope: SearchScope): SQL => {
  if ('teamId' in scope) {
    return eq(replaySearch.teamId, scope.teamId.value);
  }
  if ('lineId' in scope) {
    return eq(replaySearch.lineId, scope.lineId.value);
  }

  return 'stationId' in scope
    ? eq(replaySearch.stationId, scope.stationId.value)
    : eq(replaySearch.setId, scope.setId.value);
};

const searchReplayOf = (
  stored: StoredSearchReplay,
  currency: string,
): SearchReplay => {
  if (stored.end !== null && !isReplayEndState(stored.end)) {
    const end: string = stored.end;

    throw new InconsistentStateError(
      'search',
      `has a replay that ended in a way no longer known, ${end}`,
    );
  }

  return SearchReplay.rehydrate({
    replayId: ReplayId.of(stored.replayId),
    started: stored.started,
    end: stored.end,
    spent: stored.spent === null ? null : Money.of(stored.spent, currency),
    unpriced: stored.unpriced,
    measured: stored.measured ?? 0,
    ceiling:
      stored.ceiling === undefined || stored.ceiling === null
        ? null
        : Money.of(stored.ceiling, currency),
  });
};

const storedReplay = (replay: SearchReplay): StoredSearchReplay => ({
  replayId: replay.replayId.value,
  started: replay.started,
  end: replay.end,
  spent: replay.spent?.amount ?? null,
  unpriced: replay.unpriced,
  measured: replay.measured,
  ceiling: replay.ceiling?.amount ?? null,
});

const splitEntriesOf = (stored: readonly StoredSplitEntry[]) =>
  stored.map((each) => ({
    runId: RunId.of(each.runId),
    taskId: TaskId.of(each.taskId),
  }));

const storedSplitEntries = (
  entries: readonly { runId: RunId; taskId: TaskId }[],
): StoredSplitEntry[] =>
  entries.map((each) => ({
    runId: each.runId.value,
    taskId: each.taskId.value,
  }));

const reflectedTaskOf = (stored: StoredReflectedTask): ReflectedTask =>
  ReflectedTask.of({
    taskId: TaskId.of(stored.taskId),
    originalRunId: RunId.of(stored.originalRunId),
    replayRunId: RunId.of(stored.replayRunId),
  });

const storedReflectedTask = (task: ReflectedTask): StoredReflectedTask => ({
  taskId: task.taskId.value,
  originalRunId: task.originalRunId.value,
  replayRunId: task.replayRunId.value,
});

const causeOf = (stored: StoredFailureCause): FailureCause =>
  FailureCause.rehydrate({
    taskId: TaskId.of(stored.taskId),
    originalRunId: RunId.of(stored.originalRunId),
    replayRunId: RunId.of(stored.replayRunId),
    cause: stored.cause,
    evidence: stored.evidence,
    suggestion: stored.suggestion,
    recordedAt: new Date(stored.recordedAt),
  });

const storedCause = (cause: FailureCause): StoredFailureCause => ({
  taskId: cause.taskId.value,
  originalRunId: cause.originalRunId.value,
  replayRunId: cause.replayRunId.value,
  cause: cause.cause,
  evidence: cause.evidence,
  suggestion: cause.suggestion,
  recordedAt: cause.recordedAt.toISOString(),
});

const toIteration = (row: IterationRow, currency: string): SearchIteration =>
  SearchIteration.rehydrate({
    number: row.number,
    state: row.state,
    work: searchIterationWorkOf({
      kind: row.kind,
      runId: row.runId === null ? null : RunId.of(row.runId),
      proposals: row.proposals.map((each) =>
        SearchProposal.of({
          candidateId: CandidateId.of(each.candidateId),
          name: CandidateName.searched(each.name),
          replay: searchReplayOf(each.replay, currency),
          improved: each.improved,
          requestedBy:
            each.requestedBy === null ? null : UserId.of(each.requestedBy),
        }),
      ),
      attempts: row.attempts,
      unwritable: row.unwritable,
      incumbent: nonEmpty(row.incumbent) ? CandidateId.of(row.incumbent) : null,
      result: row.result,
      reflectedOn: row.reflectedOn.map(reflectedTaskOf),
      causes: row.causes.map(causeOf),
    }),
    agentSpent: optionalModelSpentOf(row.agentSpent),
  });

const requestOf = (stored: StoredSearchRequest): SearchRequest =>
  SearchRequest.of({
    candidateId: CandidateId.of(stored.candidateId),
    name: CandidateName.searched(stored.name),
    requestedBy: UserId.of(stored.requestedBy),
  });

const storedRequest = (request: SearchRequest): StoredSearchRequest => ({
  candidateId: request.candidateId.value,
  name: request.name.value,
  requestedBy: request.requestedBy.value,
});

const askOf = (stored: StoredSearchAsk): SearchAsk =>
  SearchAsk.of({
    id: CandidateId.of(stored.id),
    name: CandidateName.searched(stored.name),
    hypothesis: Hypothesis.of(stored.hypothesis),
    requestedBy:
      stored.requestedBy === null ? null : UserId.of(stored.requestedBy),
    from: stored.from,
  });

const storedAsk = (ask: SearchAsk): StoredSearchAsk => ({
  id: ask.id.value,
  name: ask.name.value,
  hypothesis: ask.hypothesis.value,
  requestedBy: ask.requestedBy?.value ?? null,
  from: ask.from,
});

const gateTaskOf = (stored: StoredGateTask): GateTask => ({
  taskId: TaskId.of(stored.taskId),
  runId: RunId.of(stored.runId),
  at: new Date(stored.at),
});

const storedGateTask = (task: GateTask): StoredGateTask => ({
  taskId: task.taskId.value,
  runId: task.runId.value,
  at: task.at.toISOString(),
});

const gateOf = (
  stored: StoredSearchGate | null,
  currency: string,
): SearchGate | null =>
  stored &&
  SearchGate.rehydrate({
    needed: stored.needed,
    waitDays: stored.waitDays,
    from: stored.from === null ? null : new Date(stored.from),
    tasks: stored.tasks.map(gateTaskOf),
    seed: stored.seed && searchReplayOf(stored.seed, currency),
    replays: stored.replays.map((each) => ({
      candidateId: CandidateId.of(each.candidateId),
      replay: searchReplayOf(each.replay, currency),
    })),
    closed: stored.closed ?? false,
    stoppedFor: stored.stoppedFor ?? null,
    keep: (stored.keep ?? []).map((each) => CandidateId.of(each)),
    earlier: gateOf(stored.earlier ?? null, currency),
    probe: stored.probe
      ? {
          tasks: stored.probe.tasks.map(gateTaskOf),
          replay: searchReplayOf(stored.probe.replay, currency),
          everyRepeat: stored.probe.everyRepeat,
        }
      : null,
  });

const storedGate = (gate: SearchGate | null): StoredSearchGate | null =>
  gate && {
    needed: gate.signNeeded,
    waitDays: gate.waitDays,
    from: gate.from?.toISOString() ?? null,
    tasks: gate.tasks.map(storedGateTask),
    seed: gate.seed && storedReplay(gate.seed),
    replays: gate.replays.map((each) => ({
      candidateId: each.candidateId.value,
      replay: storedReplay(each.replay),
    })),
    closed: gate.isClosed,
    stoppedFor: gate.stoppedFor,
    keep: gate.keep.map((each) => each.value),
    earlier: storedGate(gate.earlier),
    probe: gate.probe && {
      tasks: gate.probe.tasks.map(storedGateTask),
      replay: storedReplay(gate.probe.replay),
      everyRepeat: gate.probe.everyRepeat,
    },
  };

const toSearch = (
  row: SearchRow,
  iterations: readonly IterationRow[],
  judgeSpends: readonly Money[],
): Search =>
  Search.rehydrate({
    id: SearchId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    setId: ReplaySetId.of(row.setId),
    agent:
      row.harness === null
        ? null
        : SearchAgent.of({
            harness: row.harness,
            model: row.model,
            effort: row.effort,
          }),
    budget: SearchBudget.of({
      iterations: row.iterations,
      perIteration: row.perIteration,
      ceiling: Money.ceiling(row.ceilingAmount, row.ceilingCurrency),
      concurrency: row.concurrency,
      repeats: row.repeats,
      agentRuns: row.agentRuns,
      judgingPart: Money.of(row.judgingAmount, row.ceilingCurrency),
      sizedFrom: row.sizedFrom,
    }),
    objective: row.objective,
    keep: row.keep,
    aim: aimOf(row.aim),
    gate: gateOf(row.gate, row.ceilingCurrency),
    split: HeldOutSplit.rehydrate({
      searched: splitEntriesOf(row.split.searched),
      heldOut: splitEntriesOf(row.split.heldOut),
    }),
    calibrates: row.calibrates,
    seed: {
      candidateId: CandidateId.of(row.seedCandidateId),
      fingerprint: StationFingerprint.of(row.seedFingerprint),
      replay: searchReplayOf(row.seedReplay, row.ceilingCurrency),
      calibrationLack: row.seedCalibrationLack,
    },
    iterations: iterations
      .filter((each) => each.searchId === row.id)
      .sort((one, other) => one.number - other.number)
      .map((each) => toIteration(each, row.ceilingCurrency)),
    stage: searchStageOf({
      state: row.state,
      stopReason: row.stopReason,
      heldOut: row.heldOut.map((each) => ({
        candidateId: CandidateId.of(each.candidateId),
        replay: searchReplayOf(each.replay, row.ceilingCurrency),
      })),
      requests: row.requests.map(requestOf),
      dropped: row.droppedRequests.map(requestOf),
      pick: pickOf(row.pick),
      endedAt: row.endedAt,
    }),
    asks: row.asks.map(askOf),
    trigger: row.trigger,
    startedAt: row.startedAt,
    judgeSpends,
    version: row.version,
  });

// The end of a search, or of the gate it reopened later.
const LAST_ENDED_AT =
  sql<Date>`greatest(${replaySearch.endedAt}, (${replaySearch.pick}->>'decidedAt')::timestamptz)`.mapWith(
    replaySearch.endedAt,
  );

// A pick that waits for another config pull request, one ended as superseded before R11-P1-105, or one made again whose config pull request is to open.
const REPICK = sql`(${replaySearch.pick}->>'reason' = 'pull-request-open' or (${replaySearch.pick}->>'reason' = 'superseded' and ${replaySearch.pick}->>'decidedAt' is null) or (${replaySearch.pick}->>'outcome' = 'picked' and ${replaySearch.pick}->>'repicked' = 'true'))`;

@Injectable()
export class DrizzleSearchRepository implements SearchRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
    private readonly judgeSpends: DrizzleSearchJudgeSpends,
  ) {}

  async find(id: SearchId): Promise<Search | null> {
    const found = firstOf(
      await this.withIterations(eq(replaySearch.id, id.value)),
    );

    return found ?? null;
  }

  async locked(id: SearchId): Promise<Search | null> {
    const found = firstOf(
      await this.withIterations(eq(replaySearch.id, id.value), true),
    );

    return found ?? null;
  }

  findMany(ids: readonly SearchId[]): Promise<readonly Search[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }

    return this.withIterations(
      inArray(replaySearch.id, [...new Set(ids.map((each) => each.value))]),
    );
  }

  ofLineStartedSince(lineId: LineId, since: Date): Promise<readonly Search[]> {
    return this.withIterations(
      and(
        eq(replaySearch.lineId, lineId.value),
        gte(replaySearch.startedAt, since),
      ),
    );
  }

  async ranAs(run: RunId): Promise<Search | null> {
    const found = firstOf(
      await this.withIterations(
        exists(
          this.context.db
            .select({ one: replaySearchIteration.number })
            .from(replaySearchIteration)
            .where(
              and(
                eq(replaySearchIteration.searchId, replaySearch.id),
                eq(replaySearchIteration.runId, run.value),
              ),
            ),
        ),
      ),
    );

    return found ?? null;
  }

  async activeAtStation(stationId: StationId): Promise<Search | null> {
    const found = firstOf(
      await this.withIterations(
        and(eq(replaySearch.stationId, stationId.value), active),
      ),
    );

    return found ?? null;
  }

  activeOfTeam(teamId: TeamId): Promise<readonly Search[]> {
    return this.withIterations(
      and(eq(replaySearch.teamId, teamId.value), active),
    );
  }

  async runningReplays(scope: SearchScope): Promise<readonly Search[]> {
    return (
      await this.withIterations(
        and(
          withinScope(scope),
          or(
            notInArray(replaySearch.state, [...SEARCH_LIFECYCLE.terminal]),
            unpickedGate,
          ),
        ),
      )
    ).filter((each) => each.runsReplays);
  }

  awaitingReplaysOfTeam(teamId: TeamId): Promise<readonly Search[]> {
    return this.withIterations(
      and(
        eq(replaySearch.teamId, teamId.value),
        eq(replaySearch.awaitsReplays, true),
      ),
    );
  }

  async newestAtStation(stationId: StationId): Promise<Search | null> {
    const rows = await this.context.db
      .select()
      .from(replaySearch)
      .where(eq(replaySearch.stationId, stationId.value))
      .orderBy(desc(replaySearch.startedAt), desc(replaySearch.id))
      .limit(1);
    const found = firstOf(await this.ofRows(rows));

    return found ?? null;
  }

  async activeOfSet(setId: ReplaySetId): Promise<Search | null> {
    const found = firstOf(
      await this.withIterations(
        and(eq(replaySearch.setId, setId.value), active),
      ),
    );

    return found ?? null;
  }

  ofStation(stationId: StationId): Promise<readonly Search[]> {
    return this.withIterations(eq(replaySearch.stationId, stationId.value));
  }

  async waiting(): Promise<readonly Search[]> {
    return (
      await this.withIterations(
        or(eq(replaySearch.state, 'waiting'), unpickedGate),
      )
    ).filter((each) => each.waitsForGateTasks);
  }

  unprovenDeclines(): Promise<readonly Search[]> {
    return this.withIterations(
      and(
        eq(replaySearch.state, 'finished'),
        eq(replaySearch.objective, 'pattern'),
        isNull(replaySearch.gate),
        sql`${replaySearch.pick}->>'reason' = 'pattern-not-proven'`,
      ),
    );
  }

  repickCandidates(): Promise<readonly StationSearchRead[]> {
    return this.stationPicks(and(eq(replaySearch.state, 'finished'), REPICK));
  }

  repickCandidatesAt(
    stationId: StationId,
  ): Promise<readonly StationSearchRead[]> {
    return this.stationPicks(
      and(
        eq(replaySearch.stationId, stationId.value),
        eq(replaySearch.state, 'finished'),
        REPICK,
      ),
    );
  }

  picksAtStation(stationId: StationId): Promise<readonly StationSearchRead[]> {
    return this.stationPicks(eq(replaySearch.stationId, stationId.value));
  }

  // Without iterations: the columns a pick reads (R11-P1-105).
  private async stationPicks(
    where: SQL | undefined,
  ): Promise<readonly StationSearchRead[]> {
    const rows = await this.context.db
      .select({
        id: replaySearch.id,
        stationId: replaySearch.stationId,
        aim: replaySearch.aim,
        objective: replaySearch.objective,
        state: replaySearch.state,
        pick: replaySearch.pick,
        startedAt: replaySearch.startedAt,
        endedAt: replaySearch.endedAt,
      })
      .from(replaySearch)
      .where(where);

    return rows.map((row) => ({
      searchId: SearchId.of(row.id),
      stationId: StationId.of(row.stationId),
      pattern: row.aim?.code ?? null,
      objective: row.objective,
      state: row.state,
      pick: pickOf(row.pick),
      startedAt: row.startedAt,
      endedAt: row.endedAt,
    }));
  }

  ofTeam(teamId: TeamId): Promise<readonly Search[]> {
    return this.withIterations(eq(replaySearch.teamId, teamId.value));
  }

  advancing(endedAfter: Date): Promise<readonly Search[]> {
    return this.withIterations(
      or(
        active,
        eq(replaySearch.awaitsReplays, true),
        eq(replaySearch.awaitsAgentSpend, true),
        and(
          gt(replaySearch.endedAt, endedAfter),
          exists(
            this.context.db
              .select({ one: replaySearchIteration.number })
              .from(replaySearchIteration)
              .where(
                and(
                  eq(replaySearchIteration.searchId, replaySearch.id),
                  isNotNull(replaySearchIteration.runId),
                  notInArray(replaySearchIteration.state, [
                    ...SEARCH_ITERATION_LIFECYCLE.terminal,
                  ]),
                ),
              ),
          ),
        ),
        // Its replays still have runs; whether they are to be cancelled, the search says.
        and(
          gt(LAST_ENDED_AT, endedAfter),
          inArray(
            replaySearch.id,
            this.context.db
              .select({ id: replay.searchId })
              .from(replay)
              .innerJoin(replayEntry, eq(replayEntry.replayId, replay.id))
              .where(eq(replayEntry.occupying, true)),
          ),
        ),
      ),
    );
  }

  async add(added: Search): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context
        .inSavepoint(() =>
          this.context.db
            .insert(replaySearch)
            .values({ ...this.columnsOf(added), version: added.version }),
        )
        .catch((error: unknown) => {
          if (violates(error, UNIQUE_VIOLATION, ACTIVE_AT_STATION)) {
            throw new SearchInProgressError(added.station.stationId);
          }
          if (codeOf(error) === UNIQUE_VIOLATION) {
            throw new SearchVersionConflictError(added.id.value);
          }
          throw error;
        });
      await this.writeIterations(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: Search): Promise<void> {
    await this.context.inTransaction(async () => {
      const at = and(
        eq(replaySearch.id, saved.id.value),
        eq(replaySearch.version, saved.version),
      );
      const written = saved.isDeleted
        ? await this.context.db
            .delete(replaySearch)
            .where(at)
            .returning({ id: replaySearch.id })
        : await this.context.db
            .update(replaySearch)
            .set({ ...this.columnsOf(saved), version: saved.version + 1 })
            .where(at)
            .returning({ id: replaySearch.id });

      if (written.length === 0) {
        throw new SearchVersionConflictError(saved.id.value);
      }

      if (!saved.isDeleted) {
        await this.writeIterations(saved);
      }
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private columnsOf(aggregate: Search) {
    return {
      id: aggregate.id.value,
      workspaceId: aggregate.workspaceId.value,
      teamId: aggregate.teamId.value,
      lineId: aggregate.station.lineId.value,
      stationId: aggregate.station.stationId.value,
      setId: aggregate.setId.value,
      harness: aggregate.agent?.harness ?? null,
      model: aggregate.agent?.model ?? null,
      effort: aggregate.agent?.effort ?? null,
      iterations: aggregate.budget.iterations,
      perIteration: aggregate.budget.perIteration,
      sizedFrom: aggregate.budget.sizedFrom,
      ceilingAmount: aggregate.budget.ceiling.amount,
      ceilingCurrency: aggregate.budget.ceiling.currency,
      judgingAmount: aggregate.budget.judgingPart.amount,
      concurrency: aggregate.budget.concurrency,
      repeats: aggregate.budget.repeats,
      agentRuns: aggregate.budget.agentRuns,
      objective: aggregate.objective,
      keep: aggregate.keep,
      aim: storedAim(aggregate.aim),
      gate: storedGate(aggregate.gate),
      split: {
        searched: storedSplitEntries(aggregate.split.searched),
        heldOut: storedSplitEntries(aggregate.split.heldOut),
      },
      calibrates: aggregate.calibrates,
      seedCandidateId: aggregate.seed.candidateId.value,
      seedFingerprint: aggregate.seed.fingerprint.value,
      seedReplay: storedReplay(aggregate.seed.replay),
      seedCalibrationLack: aggregate.calibrationLack,
      awaitsReplays: aggregate.unendedReplays.length > 0,
      awaitsAgentSpend: aggregate.awaitingAgentSpend.length > 0,
      active: aggregate.holdsStation,
      requests: aggregate.requests.map(storedRequest),
      droppedRequests: aggregate.dropped.map(storedRequest),
      asks: aggregate.asks.map(storedAsk),
      heldOut: aggregate.heldOut.map((each) => ({
        candidateId: each.candidateId.value,
        replay: storedReplay(each.replay),
      })),
      state: aggregate.current,
      stopReason: aggregate.stopReason,
      trigger: aggregate.trigger,
      pick: storedPick(aggregate.pick),
      startedAt: aggregate.startedAt,
      endedAt: aggregate.endedAt,
    };
  }

  private async writeIterations(aggregate: Search): Promise<void> {
    await this.context.db
      .delete(replaySearchIteration)
      .where(eq(replaySearchIteration.searchId, aggregate.id.value));

    if (aggregate.iterations.length > 0) {
      await this.context.db.insert(replaySearchIteration).values(
        aggregate.iterations.map((each) => ({
          searchId: aggregate.id.value,
          number: each.number,
          runId: each.runId?.value ?? null,
          kind: each.kind,
          state: each.current,
          proposals: each.proposals.map((proposal) => ({
            candidateId: proposal.candidateId.value,
            name: proposal.name.value,
            replay: storedReplay(proposal.replay),
            improved: proposal.improved,
            requestedBy: proposal.requestedBy?.value ?? null,
          })),
          attempts: each.attempts,
          unwritable: each.unwritable,
          agentSpent: optionalStoredSpent(each.agentSpent),
          incumbent: each.incumbent?.value ?? null,
          result: each.result,
          reflectedOn: each.reflectedOn.map(storedReflectedTask),
          causes: each.causes.map(storedCause),
        })),
      );
    }
  }

  private async withIterations(
    where: SQL | undefined,
    locked = false,
  ): Promise<readonly Search[]> {
    const query = this.context.db
      .select()
      .from(replaySearch)
      .where(where)
      .orderBy(asc(replaySearch.startedAt), asc(replaySearch.id));
    const rows = locked ? await query.for('update') : await query;

    return this.ofRows(rows);
  }

  private async ofRows(rows: readonly SearchRow[]): Promise<readonly Search[]> {
    if (rows.length === 0) {
      return [];
    }

    const iterations = await this.context.db
      .select()
      .from(replaySearchIteration)
      .where(
        inArray(
          replaySearchIteration.searchId,
          rows.map((each) => each.id),
        ),
      );

    // What judging each search's runs cost, as its ledger records it (R10-21).
    const judged = await this.judgeSpends.ofSearches(
      rows.map((each) => SearchId.of(each.id)),
    );
    const judgeSpendsOf = (row: SearchRow): readonly Money[] =>
      judged
        .filter((each) => each.searchId.value === row.id)
        .map((each) => each.spent);

    return rows.map((row) => toSearch(row, iterations, judgeSpendsOf(row)));
  }
}
