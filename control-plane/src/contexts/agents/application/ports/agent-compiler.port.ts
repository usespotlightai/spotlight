import type { AgentDefinition } from '@agents/domain/aggregates/agent.aggregate';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

export const AGENT_COMPILER = Symbol('AGENT_COMPILER');

export type AgentParseResult =
  | { readonly ok: true; readonly definition: AgentDefinition }
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

export interface AgentCompilerPort {
  compile(input: unknown): AgentParseResult;
}
