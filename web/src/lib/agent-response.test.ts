import { describe, expect, it } from 'vitest';

import { AGENT_COLORS } from '@/lib/agent-avatar';
import { avatarOf, lookOf, teamAgentOf } from '@/lib/agent-response';
import { stateOf } from '@/lib/team-agent';
import { teamAgent } from '@/mocks/world/agents';

describe('lookOf', () => {
  it('reads back every look that avatarOf sends', () => {
    for (const color of AGENT_COLORS) {
      const look = { shape: 'star', color } as const;

      expect(lookOf(avatarOf(look))).toEqual(look);
    }
  });
});

describe('teamAgentOf', () => {
  it.each([
    ['active', 'Ready'],
    ['paused', 'Paused'],
    ['at-ceiling', 'At its ceiling'],
  ] as const)('says that an agent that is %s is “%s”', (standing, words) => {
    expect(stateOf(teamAgentOf(teamAgent('Juno', { standing })))).toBe(words);
  });
});
