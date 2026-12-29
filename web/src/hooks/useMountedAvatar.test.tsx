import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import type { AgentLook } from '@/lib/agent-avatar';
import type { DraftStage } from '@/lib/agent-draft-avatar';

const mounted = vi.hoisted(() => ({
  play: vi.fn(),
  update: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock('@/lib/mount-avatar', () => ({ mountAvatar: () => mounted }));

const STAR: AgentLook = { shape: 'star', color: '#3C82F5' };

const avatar = (stage?: DraftStage, look = STAR) => (
  <AgentAvatar look={look} stage={stage} />
);

const played = () => mounted.play.mock.calls.map(([move]) => String(move));

describe('useMountedAvatar', () => {
  beforeEach(() => vi.clearAllMocks());

  it('hops once for a name, however often someone pauses while typing', () => {
    const { rerender } = render(avatar('unnamed'));

    for (const stage of [
      'typing',
      'named',
      'typing',
      'named',
      'typing',
      'named',
    ] as const) {
      rerender(avatar(stage));
    }

    expect(played()).toEqual(['arrive', 'hop']);
  });

  it('refuses a name, and hops when it is created', () => {
    const { rerender } = render(avatar('typing'));

    rerender(avatar('refused'));
    rerender(avatar('creating'));

    expect(played()).toEqual(['arrive', 'refuse', 'hop']);
  });

  it('hops for the first name that is not refused', () => {
    const { rerender } = render(avatar('typing'));

    rerender(avatar('refused'));
    rerender(avatar('typing'));
    rerender(avatar('named'));

    expect(played()).toEqual(['arrive', 'refuse', 'hop']);
  });

  it('does not hop for the name when a quick creation failed', () => {
    const { rerender } = render(avatar('typing'));

    rerender(avatar('creating'));
    rerender(avatar('typing'));
    rerender(avatar('named'));

    expect(played()).toEqual(['arrive', 'hop']);
  });

  it('reacts to another look only while someone makes the agent', () => {
    const draft = render(avatar('named'));
    draft.rerender(avatar('named', { ...STAR, shape: 'clover' }));
    expect(played()).toEqual(['arrive', 'restyle']);

    mounted.play.mockClear();
    const agent = render(avatar());
    agent.rerender(avatar(undefined, { ...STAR, shape: 'clover' }));
    expect(played()).toEqual([]);
  });
});
