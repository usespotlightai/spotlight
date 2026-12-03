import {
  ConfigChangeOutcome,
  type OutcomeStage,
} from '@insights/domain/aggregates/config-change-outcome.aggregate';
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
import type {
  configChangeOutcome,
  StoredMeasureOutcome,
} from '@insights/infrastructure/persistence/drizzle/schemas/config-change-outcome.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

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

const stageOf = (row: ConfigChangeOutcomeRow): OutcomeStage => {
  if (row.closedAt === null || row.measures === null || row.closedAs === null) {
    return { kind: 'collecting', remeasureAt: row.remeasureAt };
  }

  const measures = row.measures.map(measureOf(row.closedAs));

  if (row.remeasureAt !== null) {
    throw new InconsistentStateError(
      'config change outcome',
      'is measured again only while it collects',
    );
  }

  return {
    kind: row.closedAs,
    at: row.closedAt,
    baseline: row.baseline ?? 'previous-config',
    measures,
  };
};

export const toOutcome = (row: ConfigChangeOutcomeRow): ConfigChangeOutcome =>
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
    stage: stageOf(row),
    version: row.version,
  });
