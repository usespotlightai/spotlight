import type {
  DigestedRun,
  UsageDigestRead,
} from '@maintenance/domain/value-objects/digest-read';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';

export interface LoopedToolCall extends DigestedRun {
  readonly loopedAt: Date;
  readonly tool: string;
  readonly command: string | null;
  readonly input: string | null;
  readonly loops: number;
  readonly longest: number;
  readonly calls: number;
  readonly steps: number;
  readonly cost: SpentCost | null;
}

export type ToolLoopsRead = UsageDigestRead<LoopedToolCall>;
