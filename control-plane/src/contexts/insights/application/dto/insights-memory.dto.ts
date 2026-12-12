import type { PeriodDto } from '@insights/application/dto/insights.dto';
import type { MeasureVerdict } from '@insights/domain/services/change-verdict';
import type { RunTally } from '@insights/domain/services/run-tally';

export interface ForgottenMemoryDto {
  readonly revisionId: string;
  readonly key: string;
  readonly body: string;
  readonly reason: string;
  readonly at: string;
}

export interface CutMemoryDto {
  readonly revisionId: string;
  readonly key: string;
  readonly body: string;
  readonly runs: number;
}

export interface InsightsMemoryDto {
  readonly period: PeriodDto;
  readonly standingCount: number;
  readonly memoriesBriefed: number;
  readonly memoriesRead: number;
  readonly memoriesRecalled: number;
  readonly memoriesDelivered: number;
  readonly memoriesCutThenRead: number;
  readonly runsBriefed: number;
  readonly runsRead: number;
  readonly runsRecalled: number;
  readonly runsDelivered: number;
  readonly runsCutThenRead: number;
  readonly cutThenRead: readonly CutMemoryDto[];
  readonly forgotten: readonly ForgottenMemoryDto[];
  readonly withMemories: RunTally;
  readonly withoutMemories: RunTally;
  readonly verdicts: readonly MeasureVerdict[];
}
