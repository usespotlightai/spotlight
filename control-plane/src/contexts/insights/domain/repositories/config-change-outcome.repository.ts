import type { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { ScopedRemoval } from '@insights/domain/repositories/scoped-removal';
import type { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import type { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface GoverningConfig {
  readonly stationId: StationId;
  readonly fingerprint: ConfigFingerprint;
  readonly beganAt: Date;
  readonly runId: RunId;
}

export interface ConfigChangeOutcomeRepository extends ScopedRemoval<ConfigChangeOutcome> {
  add(outcome: ConfigChangeOutcome): Promise<void>;

  save(outcome: ConfigChangeOutcome): Promise<void>;

  nextDueJob(now: Date): Promise<ConfigChangeOutcome | null>;

  dueRemeasures(
    now: Date,
    max: number,
  ): Promise<readonly ConfigChangeOutcomeId[]>;

  find(outcomeId: ConfigChangeOutcomeId): Promise<ConfigChangeOutcome | null>;

  startedBy(
    stationId: StationId,
    firstRunId: RunId,
  ): Promise<ConfigChangeOutcome | null>;

  linkedTo(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<readonly ConfigChangeOutcome[]>;

  collectingAt(stationId: StationId): Promise<readonly ConfigChangeOutcome[]>;

  governing(config: GoverningConfig): Promise<ConfigChangeOutcome | null>;

  nextStarting(config: GoverningConfig): Promise<ConfigChangeOutcome | null>;

  previousStarting(
    config: GoverningConfig,
  ): Promise<ConfigChangeOutcome | null>;

  tookEffectWithin(team: {
    readonly workspaceId: WorkspaceId;
    readonly teamId: TeamId;
    readonly from: Date;
    readonly to: Date;
  }): Promise<readonly ConfigChangeOutcome[]>;
}
