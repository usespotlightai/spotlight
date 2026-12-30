import type { AgentLook, AgentMood } from '@/lib/agent-avatar';
import { panelSearch } from '@/lib/agent-view';
import type {
  AgentWaitsForResponseDto,
  ChatSummaryResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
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
  // Whose thread it works in. Null in its team chat.
  readonly inThread?: AgentWaitsForResponseDto | null;
  // Stopped by a person: it answers, but starts nothing by itself.
  readonly paused?: boolean;
  // It answers, but starts nothing by itself until the next month.
  readonly atCeiling?: boolean;
  readonly waitsFor?: AgentWaitsForResponseDto | null;
  // Whether its team chat has something new for the viewer.
  readonly unread?: boolean;
};

export const MOOD_WORDS: Record<AgentMood, string> = {
  idle: t('agents.mood.idle'),
  queued: t('agents.mood.queued'),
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

/** Whether the viewer can help it on. One that waits for somebody else needs nothing here. */
export const needsViewer = ({ mood, waitsFor }: TeamAgent): boolean =>
  mood === 'stuck' || (mood === 'waiting' && waitsFor?.kind !== 'person');

const RESTING: ReadonlySet<AgentMood> = new Set(['idle', 'merged', 'asleep']);

const waitingWords = ({ waitsFor }: Pick<TeamAgent, 'waitsFor'>): string => {
  if (waitsFor?.kind === 'team') {
    return t('agents.mood.waitingForTeam');
  }

  return waitsFor?.kind === 'person' && nonEmpty(waitsFor.name)
    ? t('agents.mood.waitingForPerson', { person: waitsFor.name })
    : MOOD_WORDS.waiting;
};

// In one or two words.
export const stateOf = (agent: TeamAgent): string => {
  if (agent.mood === 'waiting') {
    return waitingWords(agent);
  }

  if (!RESTING.has(agent.mood)) {
    return MOOD_WORDS[agent.mood];
  }

  if (agent.paused === true) {
    return t('agents.mood.paused');
  }

  return agent.atCeiling === true
    ? t('agents.mood.atCeiling')
    : MOOD_WORDS[agent.mood];
};

/** Whether it works on something in its team chat. What it does in a thread shows there. */
export const busyInTeamChat = (
  agent: Pick<TeamAgent, 'mood' | 'inThread'>,
): boolean => busy(agent.mood) && !agent.inThread;

const threadWords = ({ inThread }: TeamAgent): string | null => {
  if (!inThread) {
    return null;
  }

  if (inThread.kind === 'you') {
    return t('agents.mood.inYourThread');
  }

  return nonEmpty(inThread.name)
    ? t('agents.mood.inThreadWith', { person: inThread.name })
    : t('agents.mood.inThread');
};

// Without the ellipsis of a title that was cut: where it is shown adds its own.
export const doingOf = (agent: TeamAgent): string =>
  agent.doing?.replace(/…$/u, '') ?? threadWords(agent) ?? stateOf(agent);

/** Whom something in a chat waits for. */
export const waitsForWords = (
  waitsFor: AgentWaitsForResponseDto | null,
  // Only one person reads a private chat, so it needs no name.
  isPrivate: boolean,
): string =>
  waitingWords({
    waitsFor: waitsFor ?? { kind: isPrivate ? 'you' : 'team', name: null },
  });

type AgentInTeam = { readonly team: Team; readonly agent: TeamAgent };

export const agentsIn = (teams: readonly Team[]): readonly AgentInTeam[] =>
  teams.flatMap((team) =>
    (team.agents ?? []).map((agent) => ({ team, agent })),
  );

export const agentsPath = (slug: string): string =>
  `${workspacePath(slug)}/agents`;

/** Leads to the first agent of a team, or to creating one. */
export const firstAgentPath = (slug: string, teamId: string): string =>
  `${teamPath(slug, teamId)}/agent`;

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

/** The page of a thread. In the team chat, a thread opens beside it instead. */
export const agentThreadPath = (
  slug: string,
  teamId: string,
  agentId: string,
  threadId: string,
): string => `${agentPath(slug, teamId, agentId)}/threads/${threadId}`;

/** Where a chat opens in a team with named agents. Null where it has a page of its own. */
export const chatWithAgentPath = (
  slug: string,
  chat: Pick<ChatSummaryResponseDto, 'id' | 'scope' | 'agentId'>,
  teamId: string,
  // One from before the team had agents opens with this one.
  firstAgentId: string | undefined,
): string | null => {
  const agentId = chat.agentId ?? firstAgentId;

  if (agentId === undefined) {
    return null;
  }

  switch (chat.scope) {
    case 'main':
      return agentPath(slug, teamId, agentId);
    case 'thread':
      return `${agentPath(slug, teamId, agentId)}${panelSearch({ thread: chat.id })}`;
    case 'private':
      return agentChatPath(slug, teamId, agentId, chat.id);
  }
};

export const agentSettingsPath = (
  slug: string,
  teamId: string,
  agentId: string,
): string => `${agentPath(slug, teamId, agentId)}/settings`;
