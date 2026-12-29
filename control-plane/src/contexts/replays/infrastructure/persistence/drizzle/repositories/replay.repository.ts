import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEntry } from '@replays/domain/entities/replay-entry.entity';
import { DispatchSlotTakenError } from '@replays/domain/exceptions/dispatch-slot-taken.error';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { DISPATCHING_REPLAY_STATES } from '@replays/domain/lifecycles/replay.lifecycle';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { Scoring } from '@replays/domain/services/entry-result';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import {
  EntryJudging,
  unjudgedOf,
} from '@replays/domain/value-objects/entry-judging.vo';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import {
  EntryPairing,
  PairVerdict,
} from '@replays/domain/value-objects/entry-pairing.vo';
import {
  type EntryReason,
  isEntryReasonCode,
  reasonOf,
} from '@replays/domain/value-objects/entry-reason';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  type ClaimMarks,
  isClaimMarks,
  TWO_CLAIM_MARKS,
} from '@replays/domain/value-objects/judging-attempt';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { ScoringHash } from '@replays/domain/value-objects/scoring-hash.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SkippedHook } from '@replays/domain/value-objects/skipped-hook.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { isUnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import {
  checksLost,
  checksOf,
  checksRow,
  LOST_CHECKS,
} from '@replays/infrastructure/persistence/drizzle/mappers/entry-checks.mapper';
import { replayStageOf } from '@replays/infrastructure/persistence/drizzle/mappers/replay-stage.mapper';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import {
  replay,
  replayEntry,
  type StoredEntryJudging,
  type StoredEntryPairing,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  modelSpentOf,
  optionalModelSpentOf,
  optionalStoredSpent,
  storedSpent,
} from '@replays/infrastructure/persistence/drizzle/stored-model-spent';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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
  ne,
  or,
  type SQL,
} from 'drizzle-orm';

type ReplayRow = typeof replay.$inferSelect;

type EntryRow = typeof replayEntry.$inferSelect;

const ofThisReplay = eq(replayEntry.replayId, replay.id);

const waiting = and(ofThisReplay, eq(replayEntry.waiting, true));

const occupying = and(ofThisReplay, eq(replayEntry.occupying, true));

const unconfirmed = and(ofThisReplay, eq(replayEntry.unconfirmed, true));

const unreplayableReasonOf = (row: EntryRow) => {
  if (row.unreplayableReason === null) {
    return null;
  }
  if (!isUnreplayableReason(row.unreplayableReason)) {
    const reason: string = row.unreplayableReason;

    throw new InconsistentStateError(
      'replay entry',
      `could not be replayed for a reason no longer known, ${reason}`,
    );
  }
  return row.unreplayableReason;
};

const endOf = (row: EntryRow): RunEnd | null => {
  if (!row.result || !row.endedAt) {
    return null;
  }
  if (row.stopped === null || row.asked === null) {
    throw new InconsistentStateError(
      'replay entry',
      'ended without saying whether it was stopped or asked a person',
    );
  }

  return RunEnd.of({
    result: row.result,
    failure: row.failure,
    stopped: row.stopped,
    asked: row.asked,
    next: row.next,
    at: row.endedAt,
  });
};

const harnessCostOf = (row: EntryRow): Money | null =>
  row.harnessCostAmount !== null && nonEmpty(row.harnessCostCurrency)
    ? Money.of(row.harnessCostAmount, row.harnessCostCurrency)
    : null;

const meteredOf = (row: EntryRow): MeteredUse =>
  MeteredUse.of({
    calls: row.meteredCalls,
    inputTokens: row.meteredInputTokens,
    outputTokens: row.meteredOutputTokens,
    cost:
      row.meteredCostAmount !== null && nonEmpty(row.meteredCostCurrency)
        ? Money.of(row.meteredCostAmount, row.meteredCostCurrency)
        : null,
  });

const measuresOf = (row: EntryRow): EntryMeasures | null => {
  if (!row.measured) {
    return null;
  }

  return EntryMeasures.of({
    ms: row.ms,
    steps: row.steps,
    errors: row.errors,
    changedLines: row.changedLines,
    harnessCost: harnessCostOf(row),
    metered: meteredOf(row),
    runSpent: optionalModelSpentOf(row.runSpent),
    tokens: {
      input: row.inputTokens,
      output: row.outputTokens,
      cacheRead: row.cacheReadTokens,
      cacheWrite: row.cacheWriteTokens,
    },
  });
};

const reasonsOf = (row: EntryRow): EntryReason[] =>
  row.reasons.map((each) => {
    if (!isEntryReasonCode(each.code)) {
      throw new InconsistentStateError(
        'replay entry',
        `has a reason no longer known, ${each.code}`,
      );
    }

    return reasonOf(each.code, each.detail, each);
  });

export const judgingOf = (
  stored: StoredEntryJudging | null,
): EntryJudging | null => {
  if (!stored) {
    return null;
  }
  if (stored.verdict) {
    return EntryJudging.judged(JudgeVerdict.of(stored.verdict));
  }

  return nonEmpty(stored.unjudged)
    ? EntryJudging.failed(unjudgedOf(stored.unjudged))
    : EntryJudging.requested();
};

export const judgingRow = (
  judging: EntryJudging | null,
): StoredEntryJudging | null =>
  judging && {
    verdict: judging.verdict && {
      reference: judging.verdict.reference,
      claimResults: [...judging.verdict.claimResults],
      inapplicable: [...judging.verdict.inapplicable],
      claims: [...judging.verdict.claims],
      passThreshold: judging.verdict.passThreshold,
      ...(judging.verdict.mustHold.length > 0
        ? { mustHold: [...judging.verdict.mustHold] }
        : {}),
      model: judging.verdict.model,
      reasons: judging.verdict.reasons.map((each) => ({
        text: each.text,
        steps: [...each.steps],
        hunks: [...each.hunks],
        claim: each.claim,
      })),
      guidance: judging.verdict.guidance,
      ...(judging.verdict.question
        ? { question: judging.verdict.question }
        : {}),
    },
    unjudged: judging.unjudged,
  };

const pairingOf = (stored: StoredEntryPairing | null): EntryPairing | null =>
  stored &&
  EntryPairing.rehydrate({
    otherRunId: RunId.of(stored.otherRunId),
    verdict: stored.verdict && PairVerdict.of(stored.verdict),
    unpaired: stored.unpaired,
  });

const pairingRow = (pairing: EntryPairing | null): StoredEntryPairing | null =>
  pairing && {
    otherRunId: pairing.otherRunId.value,
    verdict: pairing.verdict && {
      outcome: pairing.verdict.outcome,
      model: pairing.verdict.model,
      passes: pairing.verdict.passes.map((pass) => ({
        ownShownFirst: pass.ownShownFirst,
        outcome: pass.outcome,
        reasons: pass.reasons.map((each) => ({
          text: each.text,
          ownHunks: [...each.ownHunks],
          theirHunks: [...each.theirHunks],
          ownSteps: [...each.ownSteps],
          theirSteps: [...each.theirSteps],
        })),
      })),
    },
    unpaired: pairing.unpaired,
  };

const toEntry = (row: EntryRow, scoring: Scoring): ReplayEntry => {
  const lost = checksLost(row);
  const entry = ReplayEntry.rehydrate({
    position: row.position,
    original: RunId.of(row.originalRunId),
    taskId: TaskId.of(row.taskId),
    repeat: row.repeat,
    run: nonEmpty(row.runId) ? RunId.of(row.runId) : null,
    slot: row.slot,
    queued: row.queued,
    fingerprint: nonEmpty(row.fingerprint)
      ? StationFingerprint.of(row.fingerprint)
      : null,
    queueAttempts: row.queueAttempts,
    unreplayableReason: unreplayableReasonOf(row),
    notRun: row.notRun,
    end: endOf(row),
    measures: measuresOf(row),
    judging: judgingOf(row.judging),
    generationSpent: optionalModelSpentOf(row.generationSpent),
    succeeded: row.succeeded,
    reasons: reasonsOf(row),
    secondJudging: judgingOf(row.secondJudging),
    claimJudgings: row.claimJudgings.flatMap((each) => {
      const judging = judgingOf(each);

      return judging ? [judging] : [];
    }),
    ...(lost
      ? LOST_CHECKS
      : { checks: checksOf(row.checks), recheck: checksOf(row.recheck) }),
    pairing: pairingOf(row.pairing),
    skippedHooks: row.skippedHooks.map((each) =>
      SkippedHook.of(each.hook, each.because),
    ),
    skippedHooksAttempt: row.skippedHooksAttempt,
    retried: row.retriedRuns.map((each) => ({
      run: RunId.of(each.run),
      spent: modelSpentOf(each.spent),
    })),
    dueAt: row.dueAt,
  });

  return lost ? entry.scored(scoring) : entry;
};

// A replay of a pattern search started before R11-P1-78 has no count kept: it marked the claim twice, as the code that started it during the deploy does.
const claimMarksOf = (row: ReplayRow): ClaimMarks | null => {
  if (!nonEmpty(row.patternClaim)) {
    return null;
  }
  if (row.claimMarks === null) {
    return TWO_CLAIM_MARKS;
  }
  if (!isClaimMarks(row.claimMarks)) {
    throw new InconsistentStateError(
      'replay',
      'marks a pattern claim other than once or twice',
    );
  }

  return row.claimMarks;
};

const toReplay = (row: ReplayRow, entries: readonly EntryRow[]): Replay =>
  Replay.rehydrate({
    id: ReplayId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    setId: ReplaySetId.of(row.setId),
    candidateId: CandidateId.of(row.candidateId),
    liveCandidate: row.liveCandidate,
    baseline: row.baseline,
    checked: row.checked,
    rubricVersion: RubricVersion.optional(row.rubricVersion),
    scoringHash: ScoringHash.of(row.scoringHash),
    judgedBy: row.judgedBy,
    ceiling: Money.ceiling(row.ceilingAmount, row.ceilingCurrency),
    judgingPart: Money.of(row.judgingAmount, row.ceilingCurrency),
    unpricedRate:
      row.unpricedRate === null
        ? null
        : Money.of(row.unpricedRate, row.ceilingCurrency),
    plannedRate:
      row.plannedRate === null
        ? null
        : Money.of(row.plannedRate, row.ceilingCurrency),
    runSubset: row.runSubset
      ? row.runSubset.map((each) => RunId.of(each))
      : null,
    answers: row.answers
      ? row.answers.map((each) => ({
          run: RunId.of(each.run),
          answer: each.answer,
        }))
      : null,
    repeats: row.repeats,
    calibration: row.calibration,
    referenceReplayId: nonEmpty(row.referenceReplayId)
      ? ReplayId.of(row.referenceReplayId)
      : null,
    pairwiseReferenceId: nonEmpty(row.pairwiseReferenceId)
      ? ReplayId.of(row.pairwiseReferenceId)
      : null,
    searchId: nonEmpty(row.searchId) ? SearchId.of(row.searchId) : null,
    patternClaim: nonEmpty(row.patternClaim) ? row.patternClaim : null,
    claimMarks: claimMarksOf(row),
    grows: nonEmpty(row.growsReplayId) ? ReplayId.of(row.growsReplayId) : null,
    entries: entries
      .filter((each) => each.replayId === row.id)
      .sort((one, other) => one.position - other.position)
      .map((each) => toEntry(each, { checks: row.checked })),
    stage: replayStageOf(row),
    startedAt: row.startedAt,
    version: row.version,
  });

const entryRow = (replay: Replay, entry: ReplayEntry) => ({
  replayId: replay.id.value,
  pool: replay.dispatchPool.value,
  slot: entry.slot,
  position: entry.position,
  originalRunId: entry.original.value,
  taskId: entry.taskId.value,
  repeat: entry.repeat,
  runId: entry.run?.value ?? null,
  queued: entry.queued,
  fingerprint: entry.fingerprint?.value ?? null,
  queueAttempts: entry.queueAttempts,
  unreplayableReason: entry.unreplayableReason,
  notRun: entry.notRun,
  waiting: entry.isWaiting,
  occupying: entry.holdsARunner,
  unconfirmed: entry.isUnconfirmed,
  result: entry.end?.result ?? null,
  failure: entry.end?.failure ?? null,
  stopped: entry.end?.stopped ?? null,
  asked: entry.end?.asked ?? null,
  next: entry.end?.next ?? null,
  endedAt: entry.end?.at ?? null,
  measured: entry.measures !== null,
  ms: entry.measures?.ms ?? null,
  steps: entry.measures?.steps ?? null,
  errors: entry.measures?.errors ?? null,
  changedLines: entry.measures?.changedLines ?? null,
  harnessCostAmount: entry.measures?.harnessCost?.amount ?? null,
  harnessCostCurrency: entry.measures?.harnessCost?.currency ?? null,
  inputTokens: entry.measures?.tokens.input ?? null,
  outputTokens: entry.measures?.tokens.output ?? null,
  cacheReadTokens: entry.measures?.tokens.cacheRead ?? null,
  cacheWriteTokens: entry.measures?.tokens.cacheWrite ?? null,
  meteredCalls: entry.measures?.metered.calls ?? 0,
  meteredInputTokens: entry.measures?.metered.inputTokens ?? 0,
  meteredOutputTokens: entry.measures?.metered.outputTokens ?? 0,
  meteredCostAmount: entry.measures?.metered.cost?.amount ?? null,
  meteredCostCurrency: entry.measures?.metered.cost?.currency ?? null,
  runSpent: optionalStoredSpent(entry.measures?.runSpent ?? null),
  checks: checksRow(entry.checks),
  judging: judgingRow(entry.judging),
  generationSpent: optionalStoredSpent(entry.generationSpent),
  succeeded: entry.succeeded,
  reasons: entry.reasons.map((each) => ({
    code: each.code,
    detail: each.detail,
    steps: [...each.steps],
    hunks: [...each.hunks],
  })),
  secondJudging: judgingRow(entry.secondJudging),
  claimJudgings: entry.claimJudgings.flatMap((each) => {
    const stored = judgingRow(each);

    return stored ? [stored] : [];
  }),
  recheck: checksRow(entry.recheck),
  pairing: pairingRow(entry.pairing),
  skippedHooks: entry.skippedHooks.map((each) => ({
    hook: each.hook,
    because: each.because,
  })),
  skippedHooksAttempt: entry.skippedHooksAttempt,
  retriedRuns: entry.retried.map((each) => ({
    run: each.run.value,
    spent: storedSpent(each.spent),
  })),
  dueAt: entry.dueAt,
});

@Injectable()
export class DrizzleReplayRepository implements ReplayRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
    private readonly outcomes: DrizzleReplayOutcomes,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  async find(id: ReplayId): Promise<Replay | null> {
    const found = firstOf(await this.withEntries(eq(replay.id, id.value)));

    return found ?? null;
  }

  findMany(ids: readonly ReplayId[]): Promise<readonly Replay[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }

    return this.withEntries(
      inArray(replay.id, [...new Set(ids.map((each) => each.value))]),
    );
  }

  async locked(id: ReplayId): Promise<Replay | null> {
    return firstOf(await this.lockedMany([id])) ?? null;
  }

  // The lock a save takes. The entries are read after it, so they are those of the locked version.
  async lockedMany(ids: readonly ReplayId[]): Promise<readonly Replay[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.hydrated(
      await this.context.db
        .select()
        .from(replay)
        .where(inArray(replay.id, [...new Set(ids.map((each) => each.value))]))
        .orderBy(asc(replay.id))
        .for('no key update'),
    );
  }

  async ranAs(run: RunId): Promise<Replay | null> {
    const found = firstOf(
      await this.withEntries(
        exists(
          this.context.db
            .select({ one: replayEntry.position })
            .from(replayEntry)
            .where(and(ofThisReplay, eq(replayEntry.runId, run.value))),
        ),
      ),
    );

    return found ?? null;
  }

  ofSet(setId: ReplaySetId): Promise<readonly Replay[]> {
    return this.withEntries(eq(replay.setId, setId.value));
  }

  liveEndedOfSetAfter(
    setId: ReplaySetId,
    at: Date,
  ): Promise<readonly Replay[]> {
    return this.withEntries(
      and(
        eq(replay.setId, setId.value),
        eq(replay.liveCandidate, true),
        or(isNull(replay.runSubset), isNotNull(replay.growsReplayId)),
        gt(replay.endedAt, at),
      ),
    );
  }

  async healthSamplesOfSets(
    setIds: readonly ReplaySetId[],
    perGroup: number,
  ): Promise<readonly Replay[]> {
    return this.findMany(
      await this.outcomes.healthSampleCandidatesOf(setIds, perGroup),
    );
  }

  async pairingWith(replayId: ReplayId): Promise<readonly ReplayId[]> {
    const rows = await this.context.db
      .select({ id: replay.id })
      .from(replay)
      .where(
        and(
          eq(replay.pairwiseReferenceId, replayId.value),
          eq(replay.takesPairings, true),
        ),
      );

    return rows.map((each) => ReplayId.of(each.id));
  }

  ofSearch(searchId: SearchId): Promise<readonly Replay[]> {
    return this.withEntries(eq(replay.searchId, searchId.value));
  }

  async teamsDispatching(): Promise<readonly TeamId[]> {
    const rows = await this.context.db
      .selectDistinct({ teamId: replay.teamId })
      .from(replay)
      .where(
        and(
          inArray(replay.state, [...DISPATCHING_REPLAY_STATES]),
          exists(
            this.context.db
              .select({ one: replayEntry.position })
              .from(replayEntry)
              .where(waiting),
          ),
        ),
      );

    return rows.map((row) => TeamId.of(row.teamId));
  }

  inProgressOfTeam(teamId: TeamId): Promise<readonly Replay[]> {
    return this.withEntries(
      and(
        eq(replay.teamId, teamId.value),
        or(
          inArray(replay.state, [...DISPATCHING_REPLAY_STATES]),
          exists(
            this.context.db
              .select({ one: replayEntry.position })
              .from(replayEntry)
              .where(occupying),
          ),
        ),
      ),
    );
  }

  outsideSearchesInProgressOfOtherTeams(
    workspaceId: WorkspaceId,
    teamId: TeamId,
  ): Promise<readonly Replay[]> {
    return this.withEntries(
      and(
        eq(replay.workspaceId, workspaceId.value),
        ne(replay.teamId, teamId.value),
        isNull(replay.searchId),
        or(
          inArray(replay.state, [...DISPATCHING_REPLAY_STATES]),
          exists(
            this.context.db
              .select({ one: replayEntry.position })
              .from(replayEntry)
              .where(occupying),
          ),
        ),
      ),
    );
  }

  paused(): Promise<readonly Replay[]> {
    return this.withEntries(eq(replay.state, 'paused'));
  }

  pausedAtStation(stationId: StationId): Promise<readonly Replay[]> {
    return this.withEntries(
      and(eq(replay.state, 'paused'), eq(replay.stationId, stationId.value)),
    );
  }

  async newestJudgedElsewhere(
    teamId: TeamId,
    judgedBy: string,
    station: StationId,
    limit: number,
  ): Promise<readonly Replay[]> {
    const rows = await this.context.db
      .select()
      .from(replay)
      .where(
        and(
          eq(replay.teamId, teamId.value),
          eq(replay.judgedBy, judgedBy),
          ne(replay.stationId, station.value),
        ),
      )
      .orderBy(desc(replay.startedAt), desc(replay.id))
      .limit(limit);

    return [...(await this.hydrated(rows))].sort(
      (one, other) => other.startedAt.getTime() - one.startedAt.getTime(),
    );
  }

  dispatchingAtStation(stationId: StationId): Promise<readonly Replay[]> {
    return this.withEntries(
      and(
        eq(replay.stationId, stationId.value),
        inArray(replay.state, [...DISPATCHING_REPLAY_STATES]),
      ),
    );
  }

  async newestCalibrationEndedAtStationSince(
    stationId: StationId,
    since: Date,
  ): Promise<Replay | null> {
    const newest = firstOf(
      await this.context.db
        .select({ id: replay.id })
        .from(replay)
        .where(
          and(
            eq(replay.stationId, stationId.value),
            isNull(replay.searchId),
            eq(replay.liveCandidate, true),
            eq(replay.baseline, false),
            or(eq(replay.calibration, true), isNotNull(replay.growsReplayId)),
            gte(replay.endedAt, since),
          ),
        )
        .orderBy(desc(replay.endedAt))
        .limit(1),
    );

    return newest === undefined ? null : this.find(ReplayId.of(newest.id));
  }

  unconfirmed(): Promise<readonly Replay[]> {
    return this.withEntries(
      exists(
        this.context.db
          .select({ one: replayEntry.position })
          .from(replayEntry)
          .where(unconfirmed),
      ),
    );
  }

  async add(added: Replay): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context.db.insert(replay).values({
        ...this.columnsOf(added),
        version: added.version,
      });
      await this.writeEntries(added);
      await this.outcomes.put(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: Replay): Promise<void> {
    await this.context.inTransaction(async () => {
      const at = and(
        eq(replay.id, saved.id.value),
        eq(replay.version, saved.version),
      );
      const written = saved.isDeleted
        ? await this.context.db
            .delete(replay)
            .where(at)
            .returning({ id: replay.id })
        : await this.context.db
            .update(replay)
            .set({ ...this.columnsOf(saved), version: saved.version + 1 })
            .where(at)
            .returning({ id: replay.id });

      if (written.length === 0) {
        throw new ReplayVersionConflictError(saved.id.value);
      }

      if (!saved.isDeleted) {
        await this.writeEntries(saved);
        await this.outcomes.put(saved);
      }
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private columnsOf(aggregate: Replay) {
    return {
      id: aggregate.id.value,
      workspaceId: aggregate.workspaceId.value,
      teamId: aggregate.teamId.value,
      lineId: aggregate.station.lineId.value,
      stationId: aggregate.station.stationId.value,
      setId: aggregate.setId.value,
      candidateId: aggregate.candidateId.value,
      liveCandidate: aggregate.liveCandidate,
      baseline: aggregate.baseline,
      takesPairings: aggregate.takesPairings,
      checked: aggregate.checked,
      rubricVersion: aggregate.rubricVersion,
      scoringHash: aggregate.scoringHash,
      judgedBy: aggregate.judgedBy,
      ceilingAmount: aggregate.ceiling.amount,
      judgingAmount: aggregate.judgingPart.amount,
      unpricedRate: aggregate.unpricedRate?.amount ?? null,
      plannedRate: aggregate.plannedRate?.amount ?? null,
      ceilingCurrency: aggregate.ceiling.currency,
      runSubset: aggregate.runSubset
        ? aggregate.runSubset.map((each) => each.value)
        : null,
      answers: aggregate.answers
        ? aggregate.answers.map((each) => ({
            run: each.run.value,
            answer: each.answer,
          }))
        : null,
      repeats: aggregate.repeats,
      calibration: aggregate.calibration,
      referenceReplayId: aggregate.referenceReplayId?.value ?? null,
      pairwiseReferenceId: aggregate.pairwiseReferenceId?.value ?? null,
      searchId: aggregate.searchId?.value ?? null,
      patternClaim: aggregate.patternClaim,
      claimMarks: aggregate.claimMarks,
      growsReplayId: aggregate.grows?.value ?? null,
      state: aggregate.current,
      startedAt: aggregate.startedAt,
      endedAt: aggregate.endedAt,
      pausedAt: aggregate.pausedAt,
      stoppedAt: aggregate.stoppedAt,
      stoppedBecause: aggregate.stoppedBecause,
    };
  }

  private async writeEntries(aggregate: Replay): Promise<void> {
    await this.context.db
      .delete(replayEntry)
      .where(eq(replayEntry.replayId, aggregate.id.value));
    await this.context.db
      .insert(replayEntry)
      .values(aggregate.entries.map((each) => entryRow(aggregate, each)))
      .catch((error: unknown) => {
        if (violates(error, UNIQUE_VIOLATION, 'replay_entry_slot_idx')) {
          throw new DispatchSlotTakenError(aggregate.dispatchPool);
        }
        if (codeOf(error) === UNIQUE_VIOLATION) {
          throw new ReplayVersionConflictError(aggregate.id.value);
        }
        throw error;
      });
  }

  private async withEntries(
    where: SQL | undefined,
  ): Promise<readonly Replay[]> {
    return this.hydrated(
      await this.context.db
        .select()
        .from(replay)
        .where(where)
        .orderBy(asc(replay.startedAt), asc(replay.id)),
    );
  }

  private async hydrated(
    rows: readonly ReplayRow[],
  ): Promise<readonly Replay[]> {
    if (rows.length === 0) {
      return [];
    }

    const entries = await this.context.db
      .select()
      .from(replayEntry)
      .where(
        inArray(
          replayEntry.replayId,
          rows.map((each) => each.id),
        ),
      );

    const lost = entries.filter(checksLost);

    for (const replayId of new Set(lost.map((each) => each.replayId))) {
      this.logger.warn(
        {
          replayId,
          runs: lost.filter((each) => each.replayId === replayId).length,
        },
        'The first checks of runs of a replay were stored as running after they ended; their result is lost',
      );
    }

    return rows.map((row) => toReplay(row, entries));
  }
}
