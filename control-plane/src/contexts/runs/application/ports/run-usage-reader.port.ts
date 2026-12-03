import {
  UNKNOWN_USAGE_REASONS,
  type UnknownUsageReason,
} from '@runs/domain/value-objects/run-usage.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

interface SpentFacts {
  readonly amount: number;
  readonly currency: string;
}

interface RunSpentFacts {
  readonly costs: readonly SpentFacts[];
  readonly unpricedCalls: number;
}

interface TokenFacts {
  readonly input: number | null;
  readonly output: number | null;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
}

export interface MeasuredRunUsageFacts {
  readonly known: true;
  readonly ms: number | null;
  readonly steps: number;
  readonly errors: number;
  readonly changedLines: number;
  readonly contextTokens: number | null;
  readonly contextWindow: number | null;
  readonly contextOverflowed: boolean;
  readonly totalCost: SpentFacts | null;
  readonly meteredCost: SpentFacts | null;
  readonly spent: RunSpentFacts;
  readonly tokens: TokenFacts;
}

export type { UnknownUsageReason };

export const UNKNOWN_USAGE_REASON_FACTS: readonly UnknownUsageReason[] =
  UNKNOWN_USAGE_REASONS;

export interface UnknownRunUsageFacts {
  readonly known: false;
  readonly reason: UnknownUsageReason;
}

export type RunUsageFacts = MeasuredRunUsageFacts | UnknownRunUsageFacts;

export const RUN_USAGES = Symbol('RUN_USAGES');

export interface RunUsageReaderPort {
  forRuns(runIds: readonly RunId[]): Promise<Map<string, RunUsageFacts>>;
}
