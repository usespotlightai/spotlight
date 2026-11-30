import type {
  RunIdentity,
  UsageDigestRead,
} from '@maintenance/domain/value-objects/digest-read';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';

export interface FailedToolCall extends RunIdentity {
  readonly failedAt: Date;
  readonly tool: string;
  readonly command: string | null;
  readonly errorKind: string;
  readonly errorLine: string;
  readonly calls: number;
  readonly output: string | null;
  readonly stepsAfter: number;
  readonly costAfter: SpentCost | null;
}

export type ToolCallsRead = UsageDigestRead<FailedToolCall>;
