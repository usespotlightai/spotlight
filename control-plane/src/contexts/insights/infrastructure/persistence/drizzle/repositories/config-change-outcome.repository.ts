import { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import { ConfigChangeOutcomeVersionConflictError } from '@insights/domain/exceptions/config-change-outcome-version-conflict.error';
import type {
  ConfigChangeOutcomeRepository,
  GoverningConfig,
} from '@insights/domain/repositories/config-change-outcome.repository';
import {
  causeOfOlderOutcome,
  type MeasureOutcome,
} from '@insights/domain/services/change-outcome-verdicts';
import {
  changeMeasureOf,
  type ChangeVerdict,
  changeVerdictOf,
  type ClosedWindow,
  type UncomparedCause,
  uncomparedCauseOf,
} from '@insights/domain/value-objects/change-measure';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import type { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { inScope } from '@insights/infrastructure/persistence/drizzle/deletion-scope.sql';
import {
  configChangeOutcome,
  type StoredMeasureOutcome,
} from '@insights/infrastructure/persistence/drizzle/schemas/config-change-outcome.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

type ConfigChangeOutcomeRow = typeof configChangeOutcome.$inferSelect;

const storedCauseOf = (
  stored: StoredMeasureOutcome,
  verdict: ChangeVerdict | null,
  window: ClosedWindow,
): UncomparedCause | null => {
  if (stored.uncompared === undefined) {
    return causeOfOlderOutcome(window, { ...stored, verdict });
  }

  return stored.uncompared === null
    ? null
    : uncomparedCauseOf(stored.uncompared);
};

const measureOf =
  (window: ClosedWindow) =>
  (stored: StoredMeasureOutcome): MeasureOutcome => {
    const measure = changeMeasureOf(stored.measure);
    const verdict =
      stored.verdict === null ? null : changeVerdictOf(stored.verdict);
    const uncompared = storedCauseOf(stored, verdict, window);

    if (
      measure === null ||
      (stored.verdict !== null && verdict === null) ||
      (typeof stored.uncompared === 'string' && uncompared === null)
    ) {
      throw new InconsistentStateError(
        'config change outcome',
        'must keep only known measures, verdicts and causes',
      );
    }

    return { ...stored, measure, verdict, uncompared };
  };

const toOutcome = (row: ConfigChangeOutcomeRow): ConfigChangeOutcome =>
  ConfigChangeOutcome.rehydrate({
    id: ConfigChangeOutcomeId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    change: {
      before: ConfigFingerprint.of(row.fingerprintBefore),
      after: ConfigFingerprint.of(row.fingerprintAfter),
      firstRunId: RunId.of(row.firstRunId),
      tookEffectAt: row.tookEffectAt,
    },
    link: {
      pullRequest:
        row.pullRequest === null ? null : PullRequestUrl.of(row.pullRequest),
      commit:
        row.commitRepository !== null && row.commitSha !== null
          ? SourceCommit.of({
              repository: row.commitRepository,
              sha: row.commitSha,
            })
          : null,
      lookups: row.lookups,
      job: row.pending
        ? PendingJob.rehydrate({
            attempts: row.jobAttempts,
            nextAttemptAt: row.jobDueAt,
            waitingSince: row.waitingSince,
          })
        : null,
    },
    collected: row.collected,
    closing:
      row.closedAt !== null && row.measures !== null && row.closedAs !== null
        ? {
            at: row.closedAt,
            window: row.closedAs,
            baseline: row.baseline ?? 'previous-config',
            measures: row.measures.map(measureOf(row.closedAs)),
          }
        : null,
    remeasureAt: row.remeasureAt,
    version: row.version,
  });

const columnsOf = (stored: ConfigChangeOutcome) => ({
  firstRunId: stored.change.firstRunId.value,
  tookEffectAt: stored.change.tookEffectAt,
  collected: stored.collected,
  pullRequest: stored.link.pullRequest?.value ?? null,
  commitRepository: stored.link.commit?.repository.value ?? null,
  commitSha: stored.link.commit?.sha ?? null,
  lookups: stored.link.lookups,
  pending: stored.link.job !== null,
  jobAttempts: stored.link.job?.attempts ?? 0,
  jobDueAt: stored.link.job?.nextAttemptAt ?? null,
  waitingSince: stored.link.job?.waitingSince ?? null,
  closedAt: stored.closing?.at ?? null,
  remeasureAt: stored.remeasureAt,
  closedAs: stored.closing?.window ?? null,
  baseline: stored.closing?.baseline ?? null,
  measures: stored.closing ? [...stored.closing.measures] : null,
});

const at = (stored: ConfigChangeOutcome): SQL | undefined =>
  and(
    eq(configChangeOutcome.id, stored.id.value),
    eq(configChangeOutcome.version, stored.version),
  );

const startOrder = sql`(${configChangeOutcome.tookEffectAt}, ${configChangeOutcome.firstRunId} collate "C")`;

const startOf = (config: GoverningConfig): SQL =>
  sql`(${config.beganAt.toISOString()}::timestamptz, ${config.runId.value} collate "C")`;

@Injectable()
export class DrizzleConfigChangeOutcomeRepository implements ConfigChangeOutcomeRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  find(outcomeId: ConfigChangeOutcomeId): Promise<ConfigChangeOutcome | null> {
    return this.one(eq(configChangeOutcome.id, outcomeId.value));
  }

  startedBy(
    stationId: StationId,
    firstRunId: RunId,
  ): Promise<ConfigChangeOutcome | null> {
    return this.one(
      and(
        eq(configChangeOutcome.stationId, stationId.value),
        eq(configChangeOutcome.firstRunId, firstRunId.value),
      ),
    );
  }

  async linkedTo(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<readonly ConfigChangeOutcome[]> {
    const rows = await this.context.db
      .select()
      .from(configChangeOutcome)
      .where(
        and(
          eq(configChangeOutcome.workspaceId, workspaceId.value),
          eq(configChangeOutcome.pullRequest, pullRequest.value),
        ),
      )
      .orderBy(
        asc(configChangeOutcome.tookEffectAt),
        sql`${configChangeOutcome.stationId} collate "C"`,
      );

    return rows.map(toOutcome);
  }

  async collectingAt(
    stationId: StationId,
  ): Promise<readonly ConfigChangeOutcome[]> {
    const rows = await this.context.db
      .select()
      .from(configChangeOutcome)
      .where(
        and(
          eq(configChangeOutcome.stationId, stationId.value),
          isNull(configChangeOutcome.closedAt),
        ),
      )
      .orderBy(
        asc(configChangeOutcome.tookEffectAt),
        sql`${configChangeOutcome.firstRunId} collate "C"`,
      );

    return rows.map(toOutcome);
  }

  async governing(
    config: GoverningConfig,
  ): Promise<ConfigChangeOutcome | null> {
    const latest = await this.one(
      and(
        eq(configChangeOutcome.stationId, config.stationId.value),
        sql`${startOrder} <= ${startOf(config)}`,
      ),
      'latest',
    );

    return latest?.change.after === config.fingerprint ? latest : null;
  }

  nextStarting(config: GoverningConfig): Promise<ConfigChangeOutcome | null> {
    return this.one(
      and(
        eq(configChangeOutcome.stationId, config.stationId.value),
        sql`${startOrder} > ${startOf(config)}`,
      ),
      'earliest',
    );
  }

  previousStarting(
    config: GoverningConfig,
  ): Promise<ConfigChangeOutcome | null> {
    return this.one(
      and(
        eq(configChangeOutcome.stationId, config.stationId.value),
        sql`${startOrder} < ${startOf(config)}`,
      ),
      'latest',
    );
  }

  async nextDueJob(now: Date): Promise<ConfigChangeOutcome | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(configChangeOutcome)
        .where(
          and(
            eq(configChangeOutcome.pending, true),
            or(
              isNull(configChangeOutcome.jobDueAt),
              lte(configChangeOutcome.jobDueAt, now),
            ),
          ),
        )
        .orderBy(asc(configChangeOutcome.tookEffectAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? toOutcome(row) : null;
  }

  async dueRemeasures(
    now: Date,
    max: number,
  ): Promise<readonly ConfigChangeOutcomeId[]> {
    const rows = await this.context.db
      .select({ id: configChangeOutcome.id })
      .from(configChangeOutcome)
      .where(lte(configChangeOutcome.remeasureAt, now))
      .orderBy(asc(configChangeOutcome.remeasureAt))
      .limit(max);

    return rows.map((row) => ConfigChangeOutcomeId.of(row.id));
  }

  async tookEffectWithin(team: {
    readonly workspaceId: WorkspaceId;
    readonly teamId: TeamId;
    readonly from: Date;
    readonly to: Date;
  }): Promise<readonly ConfigChangeOutcome[]> {
    const rows = await this.context.db
      .select()
      .from(configChangeOutcome)
      .where(
        and(
          eq(configChangeOutcome.workspaceId, team.workspaceId.value),
          eq(configChangeOutcome.teamId, team.teamId.value),
          gte(configChangeOutcome.tookEffectAt, team.from),
          lt(configChangeOutcome.tookEffectAt, team.to),
        ),
      )
      .orderBy(
        desc(configChangeOutcome.tookEffectAt),
        asc(configChangeOutcome.id),
      );

    return rows.map(toOutcome);
  }

  add(added: ConfigChangeOutcome): Promise<void> {
    return this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(configChangeOutcome)
        .values({
          id: added.id.value,
          workspaceId: added.station.workspaceId.value,
          teamId: added.station.teamId.value,
          lineId: added.station.lineId.value,
          stationId: added.station.stationId.value,
          fingerprintBefore: added.change.before,
          fingerprintAfter: added.change.after,
          version: added.version,
          ...columnsOf(added),
        })
        .onConflictDoNothing()
        .returning({ id: configChangeOutcome.id });

      if (written.length === 0) {
        throw new ConfigChangeOutcomeVersionConflictError(added.id.value);
      }

      await this.events.dispatch(added.pullEvents());
    });
  }

  save(saved: ConfigChangeOutcome): Promise<void> {
    return this.context.inTransaction(async () => {
      const written = saved.isDeleted
        ? await this.context.db
            .delete(configChangeOutcome)
            .where(at(saved))
            .returning({ id: configChangeOutcome.id })
        : await this.context.db
            .update(configChangeOutcome)
            .set({ version: saved.version + 1, ...columnsOf(saved) })
            .where(at(saved))
            .returning({ id: configChangeOutcome.id });

      if (written.length === 0) {
        throw new ConfigChangeOutcomeVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async ofScope(
    scope: DeletionScope,
    max: number,
  ): Promise<readonly ConfigChangeOutcome[]> {
    const rows = await this.context.db
      .select()
      .from(configChangeOutcome)
      .where(inScope(configChangeOutcome, scope))
      .limit(max);

    return rows.map(toOutcome);
  }

  private async one(
    where: SQL | undefined,
    order: 'latest' | 'earliest' = 'latest',
  ): Promise<ConfigChangeOutcome | null> {
    const direction = order === 'latest' ? sql`desc` : sql`asc`;
    const row = firstOf(
      await this.context.db
        .select()
        .from(configChangeOutcome)
        .where(where)
        .orderBy(
          sql`${configChangeOutcome.tookEffectAt} ${direction}`,
          sql`${configChangeOutcome.firstRunId} collate "C" ${direction}`,
        )
        .limit(1),
    );

    return row ? toOutcome(row) : null;
  }
}
