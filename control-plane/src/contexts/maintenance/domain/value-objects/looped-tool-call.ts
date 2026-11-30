import type {
  RunIdentity,
  UsageDigestRead,
} from '@maintenance/domain/value-objects/digest-read';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';

export interface LoopedToolCall extends RunIdentity {
  readonly loopedAt: Date;
  readonly tool: string;
  readonly command: string | null;
  readonly input: string | null;
  readonly occurrences: number;
  readonly longest: number;
  readonly calls: number;
  readonly cost: SpentCost | null;
}

export type ToolLoopsRead = UsageDigestRead<LoopedToolCall>;
