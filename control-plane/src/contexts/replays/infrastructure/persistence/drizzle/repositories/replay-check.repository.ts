import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import { ReplayCheckAttemptTakenError } from '@replays/domain/exceptions/replay-check-attempt-taken.error';
import { ReplayCheckVersionConflictError } from '@replays/domain/exceptions/replay-check-version-conflict.error';
import { DISPATCHING_REPLAY_STATES } from '@replays/domain/lifecycles/replay.lifecycle';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import {
  SCORING_FIELDS,
  type ScoringField,
} from '@replays/domain/services/live-scoring';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import { SetEntriesDigest } from '@replays/domain/value-objects/set-entries-digest.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import {
  aimOf,
  storedAim,
} from '@replays/infrastructure/persistence/drizzle/pattern-aim.mapper';
import {
  replay,
  type ReusedReplaysRow,
  replayCheck,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, inArray, isNull, type SQL } from 'drizzle-orm';

const ATTEMPT_OF_CHANGE = 'replay_check_attempt_idx';

type CheckRow = typeof replayCheck.$inferSelect;

const scoringFieldOf = (raw: string): ScoringField => {
  const field = SCORING_FIELDS.find((each) => each === raw);

  if (!field) {
    throw new InconsistentStateError(
      'replay check',
      `pinned a part of the live station no longer known, ${raw}`,
    );
  }

  return field;
};

const reusedOf = (row: ReusedReplaysRow): ReusedReplays =>
  ReusedReplays.of({
    seed: ReplayId.of(row.seed),
    parts: row.parts.map((each) => ({
      replayId: ReplayId.of(each.replayId),
      runs: each.runs.map((run) => RunId.of(run)),
    })),
  });

const reusedRowOf = (reused: ReusedReplays): ReusedReplaysRow => ({
  seed: reused.seed.value,
  parts: reused.parts.map((each) => ({
    replayId: each.replayId.value,
    runs: each.runs.map((run) => run.value),
  })),
});

const toCheck = (row: CheckRow): ReplayCheck =>
  ReplayCheck.rehydrate({
    id: ReplayCheckId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    stationKey: row.stationKey,
    setId: ReplaySetId.of(row.setId),
    setEntries: SetEntriesDigest.of(row.setEntries),
    attempt: row.attempt,
    candidateId: CandidateId.of(row.candidateId),
    replayId: row.replayId === null ? null : ReplayId.of(row.replayId),
    reused: row.reused === null ? null : reusedOf(row.reused),
    ref: PlannedRef.of({
      commit: row.referenceCommit,
      pullRequest: row.referencePullRequest,
    }),
    liveFingerprint: StationFingerprint.of(row.liveFingerprint),
    candidateFingerprint: StationFingerprint.of(row.candidateFingerprint),
    liveHashes: StationHashes.of({
      behaviour: row.liveBehaviour,
      scoring: row.liveScoring,
    }),
    candidateHashes: StationHashes.of({
      behaviour: row.candidateBehaviour,
      scoring: row.candidateScoring,
    }),
    threshold: ReplayThreshold.of({
      maxRegressions: row.maxRegressions,
      ceiling: row.ceilingAmount,
      currency: row.ceilingCurrency,
      minGain: row.minGain,
      ceilingSized: row.ceilingSized,
    }),
    repeats: row.repeats,
    scoringPinnedToLive: row.scoringPinnedToLive.map(scoringFieldOf),
    baseline: row.baseline,
    aim: aimOf(row.aim),
    stoppedAt: row.stoppedAt,
    supersededAt: row.supersededAt,
    createdAt: row.createdAt,
    version: row.version,
  });

@Injectable()
export class DrizzleReplayCheckRepository implements ReplayCheckRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(id: ReplayCheckId): Promise<ReplayCheck | null> {
    const found = firstOf(await this.where(eq(replayCheck.id, id.value)));

    return found ?? null;
  }

  async locked(id: ReplayCheckId): Promise<ReplayCheck | null> {
    const found = firstOf(
      (
        await this.context.db
          .select()
          .from(replayCheck)
          .where(eq(replayCheck.id, id.value))
          .for('update')
      ).map(toCheck),
    );

    return found ?? null;
  }

  ofChange(
    stationId: StationId,
    change: CheckedChange,
  ): Promise<readonly ReplayCheck[]> {
    return this.where(
      and(
        eq(replayCheck.stationId, stationId.value),
        eq(replayCheck.change, change.value),
      ),
    );
  }

  ofPullRequest(
    stationId: StationId,
    pullRequest: number,
  ): Promise<readonly ReplayCheck[]> {
    return this.where(
      and(
        eq(replayCheck.stationId, stationId.value),
        eq(replayCheck.referencePullRequest, pullRequest),
      ),
    );
  }

  awaitingBaseline(): Promise<readonly ReplayCheck[]> {
    return this.where(eq(replayCheck.baseline, 'awaiting'));
  }

  awaitingBaselineOfSet(setId: ReplaySetId): Promise<readonly ReplayCheck[]> {
    return this.where(
      and(
        eq(replayCheck.setId, setId.value),
        eq(replayCheck.baseline, 'awaiting'),
      ),
    );
  }

  ofTeam(teamId: TeamId): Promise<readonly ReplayCheck[]> {
    return this.where(eq(replayCheck.teamId, teamId.value));
  }

  dispatchingAtStation(stationId: StationId): Promise<readonly ReplayCheck[]> {
    return this.where(
      and(
        eq(replayCheck.stationId, stationId.value),
        isNull(replayCheck.stoppedAt),
        inArray(
          replayCheck.replayId,
          this.context.db
            .select({ id: replay.id })
            .from(replay)
            .where(inArray(replay.state, [...DISPATCHING_REPLAY_STATES])),
        ),
      ),
    );
  }

  ofSet(setId: ReplaySetId): Promise<readonly ReplayCheck[]> {
    return this.where(eq(replayCheck.setId, setId.value));
  }

  async ofReplay(
    setId: ReplaySetId,
    replayId: ReplayId,
  ): Promise<ReplayCheck | null> {
    const found = firstOf(
      await this.where(
        and(
          eq(replayCheck.setId, setId.value),
          eq(replayCheck.replayId, replayId.value),
        ),
      ),
    );

    return found ?? null;
  }

  async add(added: ReplayCheck): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context.db
        .insert(replayCheck)
        .values({
          id: added.id.value,
          workspaceId: added.workspaceId.value,
          teamId: added.teamId.value,
          lineId: added.station.lineId.value,
          stationId: added.station.stationId.value,
          stationKey: added.stationKey,
          setId: added.setId.value,
          setEntries: added.setEntries,
          attempt: added.attempt,
          candidateId: added.candidateId.value,
          replayId: added.replayId?.value ?? null,
          reused: added.reused && reusedRowOf(added.reused),
          referenceCommit: added.ref.commit,
          referencePullRequest: added.ref.pullRequest,
          liveFingerprint: added.liveFingerprint.value,
          candidateFingerprint: added.candidateFingerprint.value,
          liveBehaviour: added.liveHashes.behaviour,
          liveScoring: added.liveHashes.scoring,
          candidateBehaviour: added.candidateHashes.behaviour,
          candidateScoring: added.candidateHashes.scoring,
          change: added.change.value,
          maxRegressions: added.maxRegressions,
          ceilingAmount: added.threshold.ceiling.amount,
          ceilingCurrency: added.threshold.ceiling.currency,
          ceilingSized: added.threshold.ceilingSized,
          minGain: added.threshold.minGain,
          repeats: added.repeats,
          scoringPinnedToLive: [...added.scoringPinnedToLive],
          baseline: added.baseline,
          aim: storedAim(added.aim),
          stoppedAt: added.stoppedAt,
          supersededAt: added.supersededAt,
          createdAt: added.createdAt,
          version: added.version,
        })
        .catch((error: unknown) => {
          if (violates(error, UNIQUE_VIOLATION, ATTEMPT_OF_CHANGE)) {
            throw new ReplayCheckAttemptTakenError(added.attempt);
          }
          if (codeOf(error) === UNIQUE_VIOLATION) {
            throw new ReplayCheckVersionConflictError(added.id.value);
          }
          throw error;
        });
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: ReplayCheck): Promise<void> {
    await this.context.inTransaction(async () => {
      const at = and(
        eq(replayCheck.id, saved.id.value),
        eq(replayCheck.version, saved.version),
      );
      const written = saved.isDeleted
        ? await this.context.db
            .delete(replayCheck)
            .where(at)
            .returning({ id: replayCheck.id })
        : await this.context.db
            .update(replayCheck)
            .set({
              baseline: saved.baseline,
              stoppedAt: saved.stoppedAt,
              supersededAt: saved.supersededAt,
              version: saved.version + 1,
            })
            .where(at)
            .returning({ id: replayCheck.id });

      if (written.length === 0) {
        throw new ReplayCheckVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async where(where: SQL | undefined): Promise<readonly ReplayCheck[]> {
    return (
      await this.context.db
        .select()
        .from(replayCheck)
        .where(where)
        .orderBy(asc(replayCheck.createdAt), asc(replayCheck.id))
    ).map(toCheck);
  }
}
