import type { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import type { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';

export const METERED_CALLS = Symbol('METERED_CALLS');

export interface MeteredCall {
  readonly tool: ToolName;
  readonly integration: IntegrationKey;
  readonly hook: HookKey | null;
  readonly usage: MeteredUsage;
  readonly at: Date;
}

export type MeterOutcome = 'journalled' | 'after-usage' | 'no-run';

export interface MeteredCallsPort {
  record(run: RunAttemptRef, call: MeteredCall): Promise<MeterOutcome>;
}
