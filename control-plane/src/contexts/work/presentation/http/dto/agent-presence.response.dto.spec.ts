import type { AgentMood } from '@work/domain/services/agent-mood';
import { AgentPresenceResponseDto } from '@work/presentation/http/dto/agent-presence.response.dto';
import { describe, expect, it } from 'vitest';

const namedAs = (mood: AgentMood): string =>
  new AgentPresenceResponseDto({
    agentId: 'agent_juno',
    mainChatId: null,
    mood,
    doing: null,
    inThread: null,
    waitsFor: null,
    unread: false,
  }).mood;

describe('AgentPresenceResponseDto', () => {
  it('names a queued agent as pages that are still open know it', () => {
    expect(namedAs('queued')).toBe('thinking');
    expect(namedAs('working')).toBe('working');
  });
});
