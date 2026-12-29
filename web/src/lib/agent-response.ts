import {
  AGENT_COLORS,
  type AgentLook,
  type AgentMood,
} from '@/lib/agent-avatar';
import type {
  AgentAvatarResponseDto,
  AgentPresenceResponseDto,
  TeamAgentResponseDto,
} from '@/lib/api';
import type { TeamAgent } from '@/lib/team-agent';

type ColorName = AgentAvatarResponseDto['color'];

const COLOR_NAMES: Record<(typeof AGENT_COLORS)[number], ColorName> = {
  '#F19D3A': 'amber',
  '#E94045': 'red',
  '#3C82F5': 'blue',
  '#5AC679': 'green',
  '#875CF3': 'purple',
  '#EB4799': 'pink',
  '#54B9A5': 'teal',
  '#EC712D': 'orange',
  '#97683C': 'brown',
};

export const lookOf = ({
  shape,
  color,
}: AgentAvatarResponseDto): AgentLook => ({
  shape,
  color:
    AGENT_COLORS.find((each) => COLOR_NAMES[each] === color) ?? AGENT_COLORS[0],
});

export const avatarOf = ({
  shape,
  color,
}: AgentLook): AgentAvatarResponseDto => {
  const known = AGENT_COLORS.find((each) => each === color) ?? AGENT_COLORS[0];

  return { shape, color: COLOR_NAMES[known] };
};

// The server says "thinking" of an agent whose runs all still wait for a runner.
const moodOf = (mood: AgentPresenceResponseDto['mood']): AgentMood =>
  mood === 'thinking' ? 'queued' : mood;

export const teamAgentOf = (
  agent: TeamAgentResponseDto,
  presence?: AgentPresenceResponseDto,
): TeamAgent => ({
  id: agent.id,
  name: agent.name,
  role: agent.role,
  look: lookOf(agent.avatar),
  mood: presence
    ? moodOf(presence.mood)
    : agent.standing === 'active'
      ? 'idle'
      : 'asleep',
  // An old server also says what a queued run is about.
  doing: presence?.mood === 'thinking' ? null : (presence?.doing ?? null),
  inThread: presence?.mood === 'thinking' ? null : (presence?.inThread ?? null),
  paused: agent.standing === 'paused',
  atCeiling: agent.standing === 'at-ceiling',
  waitsFor: presence?.waitsFor ?? null,
  unread: presence?.unread ?? false,
});
