import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAgents } from '@/hooks/api/useAgents';
import { teamAgent } from '@/mocks/world/agents';
import { Agent } from '@/routes/Agent';
import { partial } from '@/test/partial';

vi.mock('@/hooks/api/useAgents', () => ({
  useAgents: vi.fn(),
  useTeamsWithAgents: (_slug: string, teams: unknown) => teams,
}));
const hasChats = vi.fn<() => boolean>();

vi.mock('@/hooks/api/useHasChats', () => ({
  useHasChats: () => ({ data: hasChats(), isPending: false }),
}));
vi.mock('@/hooks/api/useAddAgent', () => ({
  useAddAgent: () => ({ isPending: false, error: null }),
}));
vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
    isPending: false,
  }),
}));
vi.mock('@/components/features/agent/AgentChats', () => ({
  AgentChats: () => <p>The team’s chats</p>,
}));

const teamHas = (names: readonly string[]) =>
  vi.mocked(useAgents).mockReturnValue(
    partial<ReturnType<typeof useAgents>>({
      data: names.map((name) => teamAgent(name, { teamId: 'team_1' })),
      isPending: false,
    }),
  );

function Address() {
  return <p>{useLocation().pathname}</p>;
}

const open = (state?: unknown) =>
  render(
    <MemoryRouter
      initialEntries={[{ pathname: '/w/acme/team/team_1/agent', state }]}
    >
      <Routes>
        <Route path="/w/:slug/team/:teamId/agent" element={<Agent />} />
        <Route path="*" element={<Address />} />
      </Routes>
    </MemoryRouter>,
  );

describe('Agent', () => {
  beforeEach(() => {
    teamHas([]);
    hasChats.mockReturnValue(false);
  });

  it('asks for an agent in a team without one', () => {
    open();

    expect(screen.getByText('No agents yet')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create agent' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('The team’s chats')).not.toBeInTheDocument();
  });

  it('keeps the chats from before the team had an agent', () => {
    hasChats.mockReturnValue(true);
    open();

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Chats/);
    expect(screen.getByText('The team’s chats')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create agent' }),
    ).toBeInTheDocument();
  });

  it('asks for the agent’s name at once when another page asks about something', () => {
    open({ prompt: 'Why did this fail?' });

    expect(
      screen.getByRole('dialog', { name: 'Name your team’s agent' }),
    ).toBeInTheDocument();
  });

  it('says the agents could not be loaded, and asks for none', () => {
    vi.mocked(useAgents).mockReturnValue(
      partial<ReturnType<typeof useAgents>>({
        data: undefined,
        isPending: true,
        errorUpdateCount: 1,
      }),
    );
    open();

    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t load/);
    expect(screen.queryByText('No agents yet')).not.toBeInTheDocument();
  });

  it('goes to the first agent of a team that has some', () => {
    teamHas(['Juno', 'Milo']);
    open();

    expect(
      screen.getByText('/w/acme/team/team_1/agents/juno'),
    ).toBeInTheDocument();
  });

  it('starts a private chat with it when another page asks about something', () => {
    teamHas(['Juno']);
    open({ prompt: 'Why did this fail?' });

    expect(
      screen.getByText('/w/acme/team/team_1/agents/juno/chats/new'),
    ).toBeInTheDocument();
  });
});
