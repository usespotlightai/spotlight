export const AGENT_MANAGERS = ['app', 'terraform'] as const;

/** Where a team changes an agent: in the app, or in its Terraform configuration. */
export type AgentManager = (typeof AGENT_MANAGERS)[number];
