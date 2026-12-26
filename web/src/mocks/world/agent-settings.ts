import type {
  AgentLine,
  AgentSettingsData,
  AgentTool,
} from '@/lib/agent-settings';
import { LOGOS } from '@/mocks/world/logos';

export const TEAM_TOOLS: readonly AgentTool[] = [
  { id: 'grafana', name: 'Grafana', logo: LOGOS.grafana },
  { id: 'linear', name: 'Linear', logo: LOGOS.linear },
  { id: 'payments-api', name: 'Payments API', logo: null },
  { id: 'sentry', name: 'Sentry', logo: LOGOS.sentry },
  { id: 'slack', name: 'Slack', logo: LOGOS.slack },
];

export const TEAM_LINES: readonly AgentLine[] = [
  { id: 'delivery', name: 'Delivery' },
  { id: 'incidents', name: 'Incidents' },
];

export const AGENT_SETTINGS: AgentSettingsData = {
  prompt: `Keep the main branch green.

Read the failed builds every morning. When a test fails for a reason that is not in the change, make a task for it.

Do not turn a test off. Ask first when a fix changes how the product works.`,
  harness: 'claude-code',
  model: 'opus',
  effort: 'medium',
  tools: ['linear', 'sentry'],
  lines: ['delivery'],
  monthlyCeiling: 50,
  spentThisMonth: 18.4,
  paused: false,
  fromTerraform: false,
};

export const NEW_AGENT_SETTINGS: AgentSettingsData = {
  ...AGENT_SETTINGS,
  prompt: '',
  model: '',
  effort: '',
  tools: [],
  lines: [],
  spentThisMonth: 0,
};
