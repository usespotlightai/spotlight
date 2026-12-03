import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  Canary,
  type CanaryApproval,
} from '@replays/domain/aggregates/canary.aggregate';
import { CanaryRunningError } from '@replays/domain/exceptions/canary-running.error';
import { CanaryVersionConflictError } from '@replays/domain/exceptions/canary-version-conflict.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import {
  canary,
  type CanaryApprovalRow,
} from '@replays/infrastructure/persistence/drizzle/schemas/canary.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, desc, eq, gte, type SQL } from 'drizzle-orm';

const RUNNING_AT_STATION = 'canary_running_station_idx';

type CanaryRow = typeof canary.$inferSelect;

const approvalOf = (row: CanaryApprovalRow): CanaryApproval =>
  row.by === 'person' ? { by: 'person', userId: UserId.of(row.userId) } : row;

const approvalRow = (approval: CanaryApproval): CanaryApprovalRow =>
  approval.by === 'person'
    ? { by: 'person', userId: approval.userId.value }
    : approval;

const endOf = (row: CanaryRow) => {
  if (row.endedAt === null || row.ending === null) {
    if (row.endedAt !== null || row.ending !== null) {
      throw new InconsistentStateError('canary', 'ended without why or when');
    }
    return null;
  }

  return {
    at: row.endedAt,
    because: row.ending,
    by: row.endedBy === null ? null : UserId.of(row.endedBy),
  };
};

const toCanary = (row: CanaryRow): Canary =>
  Canary.rehydrate({
    id: CanaryId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    pullRequestId: ConfigPullRequestId.of(row.pullRequestId),
    searchId: SearchId.of(row.searchId),
    candidateId: CandidateId.of(row.candidateId),
    basedOn: StationFingerprint.of(row.basedOn),
    proposing: StationFingerprint.of(row.proposing),
    commit: row.commit,
    plan: {
      aim: row.aim,
      share: row.share,
      margin: row.margin,
      harmMargin: row.harmMargin,
      alpha: row.alpha,
      decidableBy: row.decidableBy,
      endsAt: row.endsAt,
      onPass: row.onPass,
      ceiling: row.ceiling,
      currency: row.currency,
    },
    approval: approvalOf(row.approval),
    startedAt: row.startedAt,
    state: row.state,
    end: endOf(row),
    reading: row.reading,
    readAt: row.readAt,
    version: row.version,
  });

const changingOf = (saved: Canary) => ({
  state: saved.current,
  endedAt: saved.end?.at ?? null,
  ending: saved.end?.because ?? null,
  endedBy: saved.end?.by?.value ?? null,
  reading: saved.reading,
  readAt: saved.readAt,
});

@Injectable()
export class DrizzleCanaryRepository implements CanaryRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(id: CanaryId): Promise<Canary | null> {
    const found = firstOf(await this.where(eq(canary.id, id.value), 1));

    return found ?? null;
  }

  running(): Promise<readonly Canary[]> {
    return this.where(eq(canary.state, 'running'), null);
  }

  async runningAt(stationId: StationId): Promise<Canary | null> {
    return (
      firstOf(
        await this.where(
          and(
            eq(canary.stationId, stationId.value),
            eq(canary.state, 'running'),
          ),
          1,
        ),
      ) ?? null
    );
  }

  ofPullRequest(id: ConfigPullRequestId): Promise<readonly Canary[]> {
    return this.where(eq(canary.pullRequestId, id.value), null);
  }

  ofLineStartedSince(lineId: LineId, since: Date): Promise<readonly Canary[]> {
    return this.where(
      and(eq(canary.lineId, lineId.value), gte(canary.startedAt, since)),
      null,
    );
  }

  ofTeam(teamId: TeamId, limit: number | null): Promise<readonly Canary[]> {
    return this.where(eq(canary.teamId, teamId.value), limit);
  }

  async add(added: Canary): Promise<void> {
    const { station, plan } = added;

    await this.context.inTransaction(async () => {
      await this.context.db
        .insert(canary)
        .values({
          id: added.id.value,
          workspaceId: station.workspaceId.value,
          teamId: station.teamId.value,
          lineId: station.lineId.value,
          stationId: station.stationId.value,
          pullRequestId: added.pullRequestId.value,
          searchId: added.searchId.value,
          candidateId: added.candidateId.value,
          basedOn: added.basedOn.value,
          proposing: added.proposing.value,
          commit: added.commit,
          aim: plan.aim,
          share: plan.share,
          margin: plan.margin,
          harmMargin: plan.harmMargin,
          alpha: plan.alpha,
          decidableBy: plan.decidableBy,
          endsAt: plan.endsAt,
          onPass: plan.onPass,
          ceiling: plan.ceiling,
          currency: plan.currency,
          approval: approvalRow(added.approval),
          startedAt: added.startedAt,
          ...changingOf(added),
          version: added.version,
        })
        .catch((error: unknown) => {
          if (violates(error, UNIQUE_VIOLATION, RUNNING_AT_STATION)) {
            throw new CanaryRunningError(station.stationId.value);
          }
          throw error;
        });
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: Canary): Promise<void> {
    await this.context.inTransaction(async () => {
      const at = and(
        eq(canary.id, saved.id.value),
        eq(canary.version, saved.version),
      );
      const written = saved.isDeleted
        ? await this.context.db
            .delete(canary)
            .where(at)
            .returning({ id: canary.id })
        : await this.context.db
            .update(canary)
            .set({ ...changingOf(saved), version: saved.version + 1 })
            .where(at)
            .returning({ id: canary.id });

      if (written.length === 0) {
        throw new CanaryVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async where(
    which: SQL | undefined,
    limit: number | null,
  ): Promise<readonly Canary[]> {
    const query = this.context.db
      .select()
      .from(canary)
      .where(which)
      .orderBy(desc(canary.startedAt), desc(canary.id));

    return (await (limit === null ? query : query.limit(limit))).map(toCanary);
  }
}
