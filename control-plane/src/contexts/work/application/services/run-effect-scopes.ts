import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

/** What a run does that lasts, and that its tool calls don't tell. */
export type MarkedAct = 'push' | 'artifact' | 'reply';

/** The scopes of the effects that a run makes: each starts with the scope of its run. */
export const RunEffectScopes = {
  ofRun(runId: RunId): string {
    return `run:${runId.value}:`;
  },

  ofTool(runId: RunId, tool: Tool): string {
    return `${RunEffectScopes.ofRun(runId)}tool:${tool.value}`;
  },

  ofAct(runId: RunId, act: MarkedAct): string {
    return `${RunEffectScopes.ofRun(runId)}${act}`;
  },
};
