import type {
  AgentSettingsResponseDto,
  ChangeAgentRequestDto,
  IntegrationViewResponseDto,
} from '@/lib/api';

export type AgentSettingsData = AgentSettingsResponseDto;

/** What a person changed on the settings page, named as the API names it. */
export type AgentChange = ChangeAgentRequestDto;

export type AgentTool = {
  readonly id: string;
  readonly name: string;
  readonly logo: string | null;
};

export const LONGEST_CEILING = 6;

// Whole dollars, at least one. Null for anything else.
export const parseCeiling = (value: string): number | null =>
  /^\d+$/.test(value) && Number(value) > 0 ? Number(value) : null;

export const promptDraftKey = (agentId: string): string =>
  `spotlight.agent-prompt-draft.${agentId}`;

/** The settings as they will be once a change is saved. */
export const withChange = (
  settings: AgentSettingsData,
  { lines, avatar, ...change }: AgentChange,
): AgentSettingsData => ({
  ...settings,
  ...change,
  avatar: { ...settings.avatar, ...avatar },
  tasks: { ...settings.tasks, lines: lines ?? settings.tasks.lines },
});

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

// Null for the default of the harness.
export const effortOf = (effort: string): (typeof EFFORTS)[number] | null =>
  EFFORTS.find((each) => each === effort) ?? null;

const integrationOf = (tool: string): string => tool.replace(/\..*$/, '');

/** The integrations that an agent has any tool of. */
export const integrationsIn = (tools: readonly string[]): string[] => [
  ...new Set(tools.map(integrationOf)),
];

/** The tools once a person chose integrations. One with only some tools keeps those. */
export const toolsWith = (
  tools: readonly string[],
  chosen: readonly string[],
): string[] => {
  const had = new Set(integrationsIn(tools));
  const wanted = new Set(chosen);

  return [
    ...tools.filter((tool) => wanted.has(integrationOf(tool))),
    ...chosen.filter((integration) => !had.has(integration)),
  ];
};

/** What a team can give its agent, with what it has already although the team removed it. */
export const toolChoices = (
  integrations: readonly IntegrationViewResponseDto[],
  tools: readonly string[],
): AgentTool[] => {
  const known = integrations.map(({ integration, name, logo }) => ({
    id: integration,
    name,
    logo,
  }));

  return [
    ...known,
    ...integrationsIn(tools)
      .filter((id) => !known.some((each) => each.id === id))
      .map((id) => ({ id, name: id, logo: null })),
  ];
};
