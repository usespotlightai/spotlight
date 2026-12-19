import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

/** The scopes of the effects that a run makes: each starts with the scope of its run. */
export const RunEffectScopes = {
  ofRun(runId: RunId): string {
    return `run:${runId.value}:`;
  },

  ofTool(runId: RunId, tool: Tool): string {
    return `${RunEffectScopes.ofRun(runId)}tool:${tool.value}`;
  },
};
