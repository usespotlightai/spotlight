import type { PatternState } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import type { RateVerdict } from '@maintenance/domain/services/correction-rate';
import type { FilingBlock } from '@maintenance/domain/services/filing-block';
import type { MaintenanceMeasures } from '@maintenance/domain/services/maintenance-measures';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { CheckOutcome } from '@maintenance/domain/value-objects/history-check';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';

export interface RateChangeDto {
  readonly before: number | null;
  readonly after: number | null;
  readonly verdict: RateVerdict;
}

export interface PatternRouteDto {
  readonly kind: 'task' | 'search' | 'memory';
  readonly taskId: string | null;
  readonly memoryId: string | null;
}

export interface HistoryCheckDto {
  readonly command: string;
  readonly at: string;
  readonly caught: number;
  readonly missed: number;
  readonly tooWide: number;
  readonly notCheckable: number;
}

export interface PatternDto {
  readonly id: string;
  readonly lineId: string;
  readonly key: string;
  readonly summary: string;
  readonly type: PatternType;
  readonly state: PatternState;
  readonly rank: number;
  readonly corrections: number;
  readonly tasks: number;
  readonly recentCorrections: number;
  readonly recentTasks: number;
  readonly lastCorrectedAt: string;
  readonly surfacedAt: string | null;
  readonly fixingSince: string | null;
  readonly dismissedUntil: string | null;
  readonly route: PatternRouteDto | null;
  readonly historyCheck: HistoryCheckDto | null;
  readonly fix: RateChangeDto | null;
}

export interface CorrectionDto {
  readonly id: string;
  readonly taskId: string;
  readonly source: CorrectionSource;
  readonly text: string | null;
  readonly repository: string | null;
  readonly path: string | null;
  readonly lineStart: number | null;
  readonly lineEnd: number | null;
  readonly before: string | null;
  readonly after: string | null;
  readonly at: string;
  readonly checked: CheckOutcome | null;
}

export interface PatternDetailDto {
  readonly pattern: PatternDto;
  readonly filingBlock: FilingBlock | null;
  readonly corrections: readonly CorrectionDto[];
}

export interface LineMaintenanceDto {
  readonly lineId: string;
  readonly enabled: boolean;
  readonly automatic: boolean;
  readonly maxOpen: number;
  readonly open: number;
  readonly station: string | null;
  readonly needsStation: boolean;
  readonly spend: {
    readonly month: string;
    readonly spentUsd: number;
    readonly unpriced: number;
    readonly estimated: number;
    readonly capUsd: number;
  };
  readonly measures: MaintenanceMeasures;
  readonly correctionRate: RateChangeDto;
  readonly patterns: readonly PatternDto[];
}

export interface CheckCorrectionDto {
  readonly id: string;
  readonly source: CorrectionSource;
  readonly text: string | null;
  readonly repository: string | null;
  readonly path: string | null;
  readonly lines: { readonly start: number; readonly end: number } | null;
  readonly before: string | null;
  readonly after: string | null;
}

export interface CheckCorrectionsDto {
  readonly patternId: string;
  readonly summary: string;
  readonly setups: Readonly<Record<string, string>>;
  readonly corrections: readonly CheckCorrectionDto[];
}
