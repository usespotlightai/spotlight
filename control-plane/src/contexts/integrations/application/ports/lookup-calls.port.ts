import type { CallAttempt } from '@integrations/application/ports/integration-runtime.port';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const LOOKUP_CALLS = Symbol('LOOKUP_CALLS');

interface LookupLimitReached {
  readonly kind: 'limit-reached';
  readonly limit: number;
}

export type LookupAttempt = CallAttempt | LookupLimitReached;

export interface LookupCalling {
  call(tool: ToolName, written: unknown): Promise<LookupAttempt>;
  request(): boolean;
  unwritten(tool: ToolName, at: string | null): void;
}

export interface LookupCallsPort {
  forRead(teamId: TeamId): LookupCalling;
}
