import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentLookPicker } from '@/components/features/agents/AgentLookPicker';
import { GREETING_STATE } from '@/lib/agent-avatar';

const mounted = vi.hoisted(() => ({
  play: vi.fn(),
  update: vi.fn<(options: { state: { id: string } }) => void>(),
  destroy: vi.fn(),
}));

vi.mock('@/lib/mount-avatar', () => ({ mountAvatar: () => mounted }));

const picker = (disabled = false) => (
  <AgentLookPicker
    id="look"
    look={{ shape: 'star', color: '#3C82F5' }}
    disabled={disabled}
    onChange={vi.fn()}
  />
);

const smiles = () =>
  mounted.update.mock.calls.filter(
    ([{ state }]) => state.id === GREETING_STATE.id,
  ).length;

describe('AgentLookPicker', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['smiles at a mouse', 'mouse', false, 1],
    ['ignores a finger, which does not hover', 'touch', false, 0],
    ['ignores a mouse while it is disabled', 'mouse', true, 0],
  ] as const)('%s', (_, pointerType, disabled, expected) => {
    render(picker(disabled));

    fireEvent.pointerEnter(screen.getByTitle('Clover'), { pointerType });

    expect(smiles()).toBe(expected);
  });
});
