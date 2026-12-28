import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';
import { expect, screen, waitFor } from 'storybook/test';

import { AgentLink } from '@/components/features/agents/AgentLink';
import { AGENT_MOODS } from '@/lib/agent-avatar';
import { MOOD_WORDS, type TeamAgent } from '@/lib/team-agent';
import { JUNO, TEAM_AGENTS } from '@/mocks/world/team-agents';

type SidebarProps = { agents: readonly TeamAgent[]; openId: string };

function Sidebar({ agents, openId }: SidebarProps) {
  return (
    <MemoryRouter initialEntries={[`/w/acme/team/team_1/agents/${openId}`]}>
      <ul className="flex w-64 flex-col gap-0.5 bg-background p-3">
        {agents.map((agent) => (
          <AgentLink key={agent.id} slug="acme" teamId="team_1" agent={agent} />
        ))}
      </ul>
    </MemoryRouter>
  );
}

const meta = {
  title: 'Team/Agents/Sidebar',
  component: Sidebar,
  args: { agents: TEAM_AGENTS, openId: 'juno' },
} satisfies Meta<typeof Sidebar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const SeveralAgents: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole('link')).toHaveLength(3);
    await expect(
      canvas.getByRole('link', {
        name: 'Juno Reading last night’s failed builds',
      }),
    ).toHaveAttribute('aria-current', 'page');
  },
};

export const EveryMood: Story = {
  args: {
    openId: 'none',
    agents: AGENT_MOODS.map((mood) => ({
      ...JUNO,
      id: mood,
      name: MOOD_WORDS[mood],
      mood,
    })),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole('link')).toHaveLength(AGENT_MOODS.length);
  },
};

export const PointedAt: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.hover(canvas.getByRole('link', { name: /^Juno/ }));
    await waitFor(
      () =>
        expect(
          screen.getByText('Reading last night’s failed builds', {
            selector: '[data-slot="tooltip-content"]',
          }),
        ).toBeVisible(),
      { timeout: 3000 },
    );
  },
};
