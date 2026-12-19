import type { PeriodDto } from '@insights/application/dto/insights.dto';
import type { JudgeReading } from '@insights/application/ports/judge-changes.port';
import type { ConfigPart } from '@insights/application/ports/work.port';
import type { AgentConfigOutcome } from '@insights/domain/services/agent-config-comparison';
import type { MeasureVerdict } from '@insights/domain/services/change-verdict';
import type { SizeBound } from '@insights/domain/services/run-size';
import type { RunTally } from '@insights/domain/services/run-tally';

export interface ChangeMarkerDto {
  readonly lineId: string;
  readonly stationId: string;
  readonly fingerprint: string;
  readonly previousFingerprint: string;
  readonly firstRunAt: string;
  readonly runId: string;
  readonly before: RunTally;
  readonly after: RunTally;
  readonly verdicts: readonly MeasureVerdict[];
  readonly changes: readonly ConfigPart[];
}

export interface JudgeChangeDto {
  readonly lineId: string;
  readonly stationId: string;
  readonly appliedAt: string;
  readonly pullRequest: string | null;
  readonly proven: boolean;
  readonly readings: readonly JudgeReading[];
}

export interface InsightsChangesDto {
  readonly period: PeriodDto;
  readonly markers: readonly ChangeMarkerDto[];
  readonly judgeChanges: readonly JudgeChangeDto[];
}

export type AgentConfigOutcomeDto = AgentConfigOutcome;

export interface InsightsAgentConfigsDto {
  readonly period: PeriodDto;
  readonly stationId: string | null;
  readonly size: string | null;
  readonly sizes: readonly SizeBound[];
  readonly minRuns: number;
  readonly currency: string | null;
  readonly agentConfigs: readonly AgentConfigOutcomeDto[];
}
