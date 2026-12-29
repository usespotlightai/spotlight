import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SetupSteps } from '@/components/features/onboarding/SetupSteps';
import { installUrlFor } from '@/lib/github';
import type { TeamAgent } from '@/lib/team-agent';

const refetch = vi.fn();
const onboardingState = {
  data: undefined as unknown,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  refetch,
};

vi.mock('@/hooks/api/useCustomSettingsPages', () => ({
  useCustomSettingsPages: () => ({
    data: [],
    isPending: false,
    errorUpdateCount: 0,
  }),
}));

vi.mock('@/hooks/usePlatformPool', () => ({
  usePlatformPool: () => null,
}));

vi.mock('@/hooks/api/useOnboarding', () => ({
  useOnboarding: () => onboardingState,
}));

const INSTALL = 'https://github.com/apps/spotlight/installations/new';
const githubState = {
  data: { connected: false, installUrl: INSTALL as string | null },
  isPending: false,
  errorUpdateCount: 0,
};

vi.mock('@/hooks/api/useGitHub', () => ({
  useGitHub: () => githubState,
}));

const connectInstallation = vi.fn();
let installed: {
  id: string;
  account: string;
  usedElsewhere: boolean;
  usedBy: string | null;
}[] = [];

vi.mock('@/hooks/api/useGitHubInstallations', () => ({
  useGitHubInstallations: () => ({
    data: installed,
    isPending: false,
    errorUpdateCount: 0,
  }),
}));

vi.mock('@/hooks/api/useConnectGitHubInstallation', () => ({
  useConnectGitHubInstallation: () => ({
    mutate: connectInstallation,
    isPending: false,
  }),
}));

const role = vi.fn<() => string>(() => 'owner');

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: role() } }),
}));

vi.mock('@/hooks/api/useSetModelKey', () => ({
  useSetModelKey: () => ({ isPending: false, isError: false }),
}));

const KEY_STEP = {
  key: 'model-key',
  title: 'Add a model key',
  description: 'Claude Code needs an Anthropic key.',
};

let agents: TeamAgent[] = [];
vi.mock('@/hooks/api/useAgents', () => ({ useAgentsOfTeam: () => agents }));

let met = false;
vi.mock('@/hooks/api/useAgentMet', () => ({ useAgentMet: () => met }));

const JUNO: TeamAgent = {
  id: 'juno',
  name: 'Juno',
  role: '',
  look: { shape: 'flower', color: '#F19D3A' },
  mood: 'idle',
  doing: null,
};

const STEPS = [
  {
    key: 'github',
    title: 'Install the GitHub App',
    description: 'So Spotlight can read and write.',
  },
  {
    key: 'harness',
    title: 'Connect a host',
    description: 'A runner with an agent harness installed.',
  },
  {
    key: 'configuration',
    title: 'Set up configuration as code',
    description:
      'Your own agent drafts the Terraform from your team’s code and opens a pull request.',
  },
];

const onboarding = (done: string[] = []) => ({
  steps: STEPS.map((step) => ({ ...step, done: done.includes(step.key) })),
});

const BODY = '1. Install the GitHub App. So Spotlight can read and write.';

const showing = (resolved = false) =>
  render(
    <MemoryRouter initialEntries={['/w/acme/inbox/item_1']}>
      <Routes>
        <Route
          path="/w/:slug/inbox/:itemId"
          element={
            <SetupSteps
              teamId="team_1"
              body={BODY}
              resolved={resolved}
              about={{
                title: 'Set up your team',
                description:
                  'A few quick steps will get everything ready for your team to start working with Spotlight.',
              }}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  onboardingState.isPending = false;
  onboardingState.errorUpdateCount = 0;
  refetch.mockReset();
  githubState.data = { connected: false, installUrl: INSTALL };
  githubState.isPending = false;
  installed = [];
  agents = [];
  met = false;
  connectInstallation.mockReset();
});

describe('SetupSteps', () => {
  it('keeps the steps’ place while they load, under the heading it already has', () => {
    onboardingState.data = undefined;
    onboardingState.isPending = true;
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading setup steps' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Set up your team')).toBeInTheDocument();
    expect(screen.queryByText(BODY)).not.toBeInTheDocument();
  });

  it('keeps the steps’ place until it knows how to reach GitHub', () => {
    onboardingState.data = onboarding();
    githubState.isPending = true;
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading setup steps' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Install on GitHub' }),
    ).not.toBeInTheDocument();
  });

  it('gives each step still to do a control of its own', () => {
    onboardingState.data = onboarding();
    showing();

    expect(
      screen.getByRole('link', { name: 'Install on GitHub' }),
    ).toHaveAttribute(
      'href',
      installUrlFor('https://github.com/apps/spotlight/installations/new', {
        slug: 'acme',
        teamId: 'team_1',
        from: '/w/acme/inbox/item_1',
      }),
    );
    expect(screen.getByRole('link', { name: 'Go to runners' })).toHaveAttribute(
      'href',
      '/w/acme/settings/runners',
    );
  });

  it('connects an installation that is already on GitHub, where GitHub would not send the person back', async () => {
    installed = [
      { id: '42', account: 'acme', usedElsewhere: false, usedBy: null },
    ];
    onboardingState.data = onboarding();
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Connect GitHub' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'acme' }),
    );

    expect(connectInstallation).toHaveBeenCalledWith('42');
  });

  it('offers to configure the App once it is installed', async () => {
    installed = [
      { id: '42', account: 'acme', usedElsewhere: false, usedBy: null },
    ];
    githubState.data = { connected: true, installUrl: INSTALL };
    onboardingState.data = onboarding(['github']);
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: /Install the GitHub App/ }),
    );

    expect(
      screen.getByRole('link', { name: 'Configure on GitHub' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Install on GitHub' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Connect GitHub' }),
    ).not.toBeInTheDocument();
  });

  it('collapses a done step, keeping the next one open', () => {
    installed = [
      { id: '42', account: 'acme', usedElsewhere: false, usedBy: null },
    ];
    githubState.data = { connected: true, installUrl: INSTALL };
    onboardingState.data = onboarding(['github']);
    showing();

    expect(
      screen.getByRole('button', { name: /Install the GitHub App/ }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByRole('link', { name: 'Go to runners' }),
    ).toBeInTheDocument();
  });

  it('shows no install control where GitHub would not say', () => {
    githubState.data = { connected: false, installUrl: null };
    onboardingState.data = onboarding();
    showing();

    expect(
      screen.queryByRole('link', { name: 'Install on GitHub' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Install the GitHub App')).toBeInTheDocument();
  });

  it('shows the opening heading and text itself', () => {
    onboardingState.data = onboarding();
    showing();

    expect(
      screen.getByRole('heading', { name: 'Set up your team' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'A few quick steps will get everything ready for your team to start working with Spotlight.',
      ),
    ).toBeInTheDocument();
  });

  it('collapses the harness step once a runner reports one', () => {
    onboardingState.data = onboarding(['harness']);
    showing();

    expect(
      screen.getByRole('button', { name: /Connect a host/ }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByRole('link', { name: 'Install on GitHub' }),
    ).toBeInTheDocument();
  });

  it('says the steps could not be loaded, and offers to try again', async () => {
    onboardingState.data = undefined;
    onboardingState.errorUpdateCount = 1;
    showing();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the setup steps.',
    );
    expect(screen.getByText('Set up your team')).toBeInTheDocument();
    expect(screen.queryByText(BODY)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });

  it('falls back to the words it was written with', () => {
    onboardingState.data = undefined;
    showing();

    expect(screen.getByText(BODY)).toBeInTheDocument();
  });

  it('locks every control once the item is resolved', () => {
    githubState.data = { connected: true, installUrl: INSTALL };
    onboardingState.data = onboarding(['github', 'harness']);
    showing(true);

    const install = screen.getByRole('link', { name: 'Configure on GitHub' });
    expect(install.closest('[inert]')).not.toBeNull();
  });

  it('leaves the controls usable while the item is unresolved', () => {
    onboardingState.data = onboarding();
    showing(false);

    const install = screen.getByRole('link', { name: 'Install on GitHub' });
    expect(install.closest('[inert]')).toBeNull();
  });

  it('gives the command that adds the setup skill', () => {
    onboardingState.data = onboarding(['github', 'harness']);
    showing();

    expect(
      screen.getByText(
        `spotlight skills add setup --url ${window.location.origin}`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy command' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/\/spotlight-setup/)).toBeInTheDocument();
  });

  it('gives the command before GitHub and a host are ready', () => {
    onboardingState.data = onboarding();
    showing();

    expect(
      screen.getByText(
        `spotlight skills add setup --url ${window.location.origin}`,
      ),
    ).toBeInTheDocument();
  });

  it('takes a model key also after the item is resolved, until there is one', () => {
    const { steps } = onboarding(['github', 'harness', 'configuration']);
    onboardingState.data = { steps: [...steps, { ...KEY_STEP, done: false }] };
    const { unmount } = showing(true);

    expect(screen.getByLabelText('API key').closest('[inert]')).toBeNull();
    unmount();

    onboardingState.data = { steps: [...steps, { ...KEY_STEP, done: true }] };
    showing(true);

    expect(screen.getByLabelText('API key').closest('[inert]')).not.toBeNull();
  });

  it('asks nothing of a member once there is a model key', () => {
    role.mockReturnValueOnce('member');
    onboardingState.data = { steps: [{ ...KEY_STEP, done: true }] };
    showing();

    expect(screen.getByText(KEY_STEP.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /model key/ })).toBeNull();
    expect(screen.queryByText(/Ask an owner/)).toBeNull();
  });

  it('collapses the configuration step once Terraform writes the state', () => {
    onboardingState.data = onboarding(['github', 'harness', 'configuration']);
    showing();

    expect(
      screen.getByRole('button', { name: /Set up configuration as code/ }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('has no agent to meet on a team without one', () => {
    onboardingState.data = onboarding(['harness']);
    showing();

    expect(screen.queryByText(/^Meet/)).not.toBeInTheDocument();
  });

  it('waits for a host before the team can meet its agent', () => {
    agents = [JUNO];
    onboardingState.data = onboarding();
    showing();

    expect(screen.getByText('Meet Juno')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open chat' }).closest('[inert]'),
    ).not.toBeNull();
  });

  it('has the team meet its agent after the model key, without waiting for one', () => {
    agents = [JUNO];
    const { steps } = onboarding(['harness']);
    onboardingState.data = { steps: [...steps, { ...KEY_STEP, done: false }] };
    showing();

    const items = screen.getAllByRole('listitem').map((e) => e.textContent);
    expect(items.findIndex((text) => text.includes('Meet Juno'))).toBe(
      items.findIndex((text) => text.includes(KEY_STEP.title)) + 1,
    );
    expect(
      screen.getByRole('link', { name: 'Open chat' }).closest('[inert]'),
    ).toBeNull();
  });

  it('leads to the agent’s chat once a host is connected', () => {
    agents = [JUNO];
    onboardingState.data = onboarding(['harness']);
    showing();

    const open = screen.getByRole('link', { name: 'Open chat' });
    expect(open.closest('[inert]')).toBeNull();
    expect(open).toHaveAttribute('href', '/w/acme/team/team_1/agents/juno');
  });

  it('collapses the meeting once somebody has replied', () => {
    agents = [JUNO];
    met = true;
    onboardingState.data = onboarding(['harness']);
    showing();

    expect(screen.getByRole('button', { name: /Meet Juno/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});
