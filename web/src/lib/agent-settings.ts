import type { AgentDraft } from '@/lib/agent-draft';

export type AgentTool = {
  readonly id: string;
  readonly name: string;
  readonly logo: string | null;
};

export type AgentLine = { readonly id: string; readonly name: string };

export type AgentSettingsData = {
  readonly prompt: string;
  readonly harness: string;
  // Empty for the default of the harness.
  readonly model: string;
  readonly effort: string;
  readonly tools: readonly string[];
  // Where it starts tasks by itself. On the others it proposes them.
  readonly lines: readonly string[];
  readonly monthlyCeiling: number;
  readonly spentThisMonth: number;
  readonly paused: boolean;
  readonly fromTerraform: boolean;
};

export type AgentChange = Partial<AgentDraft> &
  Partial<Omit<AgentSettingsData, 'spentThisMonth' | 'fromTerraform'>>;

type AgentRights = {
  // Its name, avatar, prompt and model.
  readonly describe: boolean;
  // What it can reach and spend, and whether it exists.
  readonly limit: boolean;
};

export const rightsOver = (
  { fromTerraform }: AgentSettingsData,
  admin: boolean,
): AgentRights => ({
  describe: !fromTerraform,
  limit: !fromTerraform && admin,
});

export const LONGEST_CEILING = 6;

// Whole dollars, at least one. Null for anything else.
export const parseCeiling = (value: string): number | null =>
  /^\d+$/.test(value) && Number(value) > 0 ? Number(value) : null;

export const promptDraftKey = (agentId: string): string =>
  `spotlight.agent-prompt-draft.${agentId}`;
