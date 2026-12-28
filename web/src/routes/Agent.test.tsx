import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAgents } from '@/hooks/api/useAgents';
import { teamAgent } from '@/mocks/world/agents';
import { Agent } from '@/routes/Agent';
import { partial } from '@/test/partial';

vi.mock('@/hooks/api/useAgents', () => ({ useAgents: vi.fn() }));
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
  beforeEach(() => teamHas([]));

  it('opens the team’s chats with its agent under an Agent breadcrumb', () => {
    open();

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Agent/);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Agent' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Platform/ })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
    expect(screen.getByText('The team’s chats')).toBeInTheDocument();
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
