import type { AgentLook, AgentMood } from '@/lib/agent-avatar';
import type { ArtifactResponseDto } from '@/lib/api';
import type { PublishedVersion } from '@/lib/artifact';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import type { Person } from '@/lib/person';
import { type Team, teamPath } from '@/lib/team';
import { workspacePath } from '@/lib/workspace';

export type TeamAgent = {
  readonly id: string;
  readonly name: string;
  // Empty for one that does whatever its team asks.
  readonly role: string;
  readonly look: AgentLook;
  readonly mood: AgentMood;
  // What it does right now, in its own words.
  readonly doing: string | null;
  // Stopped by a person: it answers, but starts nothing by itself.
  readonly paused?: boolean;
  // It answers, but starts nothing by itself until the next month.
  readonly atCeiling?: boolean;
};

export type AgentArtifact = ArtifactResponseDto;

export type AgentTask = {
  readonly id: string;
  readonly title: string;
  readonly station: string;
  readonly progress: number;
};

type Said = {
  readonly id: string;
  readonly at: string;
  readonly body: string;
};

export type AgentEntry =
  | (Said & { readonly kind: 'person'; readonly person: Person })
  | (Said & {
      readonly kind: 'agent';
      readonly agent: TeamAgent;
      readonly published?: readonly PublishedVersion[];
      readonly tasks?: readonly AgentTask[];
    })
  | (Said & { readonly kind: 'happened' });

export type AgentThread = {
  // The message it started from.
  readonly entryId: string;
  readonly title: string;
  readonly replies: readonly AgentEntry[];
};

type AgentPrivateChat = {
  readonly id: string;
  readonly title: string;
  readonly entries: readonly AgentEntry[];
};

type AgentPlan = {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly repeats: boolean;
};

export type AgentPageData = {
  readonly agent: TeamAgent;
  // Its team has nothing connected yet that it can run on.
  readonly needsHost?: boolean;
  readonly entries: readonly AgentEntry[];
  readonly artifacts: readonly AgentArtifact[];
  readonly threads: readonly AgentThread[];
  readonly privateChats: readonly AgentPrivateChat[];
  readonly plans: readonly AgentPlan[];
};

export const MOOD_WORDS: Record<AgentMood, string> = {
  idle: t('agents.mood.idle'),
  thinking: t('agents.mood.thinking'),
  working: t('agents.mood.working'),
  waiting: t('agents.mood.waiting'),
  stuck: t('agents.mood.stuck'),
  merged: t('agents.mood.merged'),
  asleep: t('agents.mood.asleep'),
};

export const NEW_CHAT = 'new';

export const busy = (mood: AgentMood): boolean =>
  mood === 'thinking' || mood === 'working';

export const needsSomeone = (mood: AgentMood): boolean =>
  mood === 'waiting' || mood === 'stuck';

// In one or two words.
export const stateOf = (agent: TeamAgent): string => {
  if (agent.paused === true) {
    return t('agents.mood.paused');
  }

  return agent.atCeiling === true
    ? t('agents.mood.atCeiling')
    : MOOD_WORDS[agent.mood];
};

export const doingOf = (agent: TeamAgent): string =>
  agent.doing ?? stateOf(agent);

type AgentInTeam = { readonly team: Team; readonly agent: TeamAgent };

export const agentsIn = (teams: readonly Team[]): readonly AgentInTeam[] =>
  teams.flatMap((team) =>
    (team.agents ?? []).map((agent) => ({ team, agent })),
  );

export const agentsPath = (slug: string): string =>
  `${workspacePath(slug)}/agents`;

export const agentPath = (
  slug: string,
  teamId: string,
  agentId: string,
): string => `${teamPath(slug, teamId)}/agents/${agentId}`;

export const agentChatPath = (
  slug: string,
  teamId: string,
  agentId: string,
  chatId: string,
): string => `${agentPath(slug, teamId, agentId)}/chats/${chatId}`;

export const agentSettingsPath = (
  slug: string,
  teamId: string,
  agentId: string,
): string => `${agentPath(slug, teamId, agentId)}/settings`;

export const sameDay = (one: string, other: string): boolean =>
  new Date(one).toDateString() === new Date(other).toDateString();

export const timeOf = (at: string): string =>
  formatDate(new Date(at), { hour: 'numeric', minute: '2-digit' });

export const dayOf = (at: string): string =>
  sameDay(at, new Date().toISOString())
    ? t('agents.dayMarker.today')
    : formatDate(new Date(at), { month: 'short', day: 'numeric' });
