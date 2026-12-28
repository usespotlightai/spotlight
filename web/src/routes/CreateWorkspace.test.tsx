import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { wasCreatedHere } from '@/lib/setup-status';
import { CreateWorkspace } from '@/routes/CreateWorkspace';

vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => ({
    data: { user: { email: 'dev@example.com' } },
    isPending: false,
  }),
}));

const createWorkspace =
  vi.fn<
    (input: unknown, options: { onSuccess: (data?: unknown) => void }) => void
  >();
const createState = {
  mutate: createWorkspace,
  isPending: false,
};
vi.mock('@/hooks/api/useCreateWorkspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/api/useCreateWorkspace')>()),
  useCreateWorkspace: () => createState,
}));

const addAgent =
  vi.fn<
    (
      input: unknown,
      options: { onSuccess: () => void; onError: () => void },
    ) => void
  >();
const addState = {
  mutate: addAgent,
  reset: vi.fn(),
  isPending: false,
  error: null as Error | null,
};
vi.mock('@/hooks/api/useAddAgent', () => ({ useAddAgent: () => addState }));

const navigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => navigate,
}));

const signOut = vi.fn();
vi.mock('@/hooks/api/useSignOut', () => ({
  useSignOut: () => ({ mutate: signOut, isPending: false }),
}));

const renderPage = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={['/workspaces/new']}>
        <CreateWorkspace />
      </MemoryRouter>
    </QueryClientProvider>,
  );

type User = ReturnType<typeof userEvent.setup>;

const nameAgent = async (user: User) => {
  await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Juno');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
};

const CREATED = {
  id: 'ws_1',
  name: 'Acme Inc.',
  slug: 'acme-inc',
  teams: [{ id: 'team_1', name: 'Platform' }],
};

const reachSurvey = async (user: User, teamName = 'Platform') => {
  await user.type(screen.getByLabelText('Workspace name'), 'Acme Inc.');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(screen.getByLabelText('Team name'), teamName);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await nameAgent(user);
};

const chooseRole = async (user: User, role: string) => {
  await user.click(screen.getByRole('button', { name: /^Role:/ }));
  await user.click(await screen.findByRole('menuitemradio', { name: role }));
};

beforeEach(() => {
  createWorkspace.mockReset();
  addAgent.mockReset();
  navigate.mockReset();
  addState.error = null;
  createState.isPending = false;
});

describe('CreateWorkspace', () => {
  it('shows who is signed in', () => {
    renderPage();

    expect(screen.getByText('dev@example.com')).toBeInTheDocument();
  });

  it('signs the user out', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(signOut).toHaveBeenCalled();
  });

  it('derives the URL from the workspace name', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Workspace name'), 'Acme Inc.');

    expect(screen.getByLabelText('Workspace URL')).toHaveValue('acme-inc');
  });

  it('shows the address on the host the app is served from', () => {
    renderPage();

    expect(screen.getByLabelText('Workspace URL')).toHaveAccessibleDescription(
      `${window.location.host}/w/`,
    );
  });

  it('stops deriving the URL once it is edited by hand', async () => {
    const user = userEvent.setup();
    renderPage();

    const name = screen.getByLabelText('Workspace name');
    const url = screen.getByLabelText('Workspace URL');

    await user.type(name, 'Acme');
    await user.clear(url);
    await user.type(url, 'Spot Light');
    await user.type(name, ' Inc.');

    expect(url).toHaveValue('spot-light');
  });

  it('keeps the first step blocked until the workspace is named', async () => {
    const user = userEvent.setup();
    renderPage();

    const submit = screen.getByRole('button', { name: 'Continue' });
    expect(submit).toBeDisabled();

    await user.type(screen.getByLabelText('Workspace name'), 'Acme');

    expect(submit).toBeEnabled();
  });

  it('needs the team name before creating anything', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Workspace name'), 'Acme Inc.');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByLabelText('Team name')).toBeInTheDocument();
    expect(screen.queryByLabelText('Workspace name')).not.toBeInTheDocument();
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it('keeps the second step blocked until the team is named', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Workspace name'), 'Acme Inc.');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await user.type(screen.getByLabelText('Team name'), 'Platform');

    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('asks for the role and the referral source after the agent', async () => {
    const user = userEvent.setup();
    renderPage();

    await reachSurvey(user);

    expect(screen.getByText('What is your role?')).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Where did you hear about us\?/),
    ).toBeInTheDocument();
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it('keeps the last step blocked until a role is chosen', async () => {
    const user = userEvent.setup();
    renderPage();

    await reachSurvey(user);

    expect(
      screen.getByRole('button', { name: 'Create workspace' }),
    ).toBeDisabled();

    await chooseRole(user, 'Founder');

    expect(
      screen.getByRole('button', { name: 'Create workspace' }),
    ).toBeEnabled();
  });

  it('keeps the agent and the team when stepped back from the survey', async () => {
    const user = userEvent.setup();
    renderPage();

    await reachSurvey(user);
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Juno');

    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByLabelText('Team name')).toHaveValue('Platform');
  });

  it('keeps the workspace name when stepped back', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Workspace name'), 'Acme Inc.');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByLabelText('Workspace name')).toHaveValue('Acme Inc.');
    expect(screen.getByLabelText('Workspace URL')).toHaveValue('acme-inc');
  });

  it('submits the trimmed names and the normalised slug', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Workspace name'), '  Acme Inc.  ');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(screen.getByLabelText('Team name'), '  Platform  ');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await nameAgent(user);
    await chooseRole(user, 'Engineering');
    await user.type(
      screen.getByLabelText(/Where did you hear about us\?/),
      '  Hacker News  ',
    );
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));

    expect(createWorkspace).toHaveBeenCalledWith(
      {
        name: 'Acme Inc.',
        slug: 'acme-inc',
        teamName: 'Platform',
        survey: { jobFunction: 'engineering', referralSource: 'Hacker News' },
      },
      expect.anything(),
    );
  });

  it('sends no referral source when it is left blank', async () => {
    const user = userEvent.setup();
    renderPage();

    await reachSurvey(user);
    await chooseRole(user, 'Data');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));

    expect(createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        survey: { jobFunction: 'data', referralSource: null },
      }),
      expect.anything(),
    );
  });

  it('blocks a second submit while one is in flight', async () => {
    const user = userEvent.setup();
    renderPage();

    await reachSurvey(user);
    createState.isPending = true;
    await chooseRole(user, 'Founder');

    expect(
      screen.getByRole('button', { name: 'Creating workspace…' }),
    ).toBeDisabled();
  });

  it('creates the agent on the new team, then lands in the inbox', async () => {
    const user = userEvent.setup();
    renderPage();

    await reachSurvey(user);
    await chooseRole(user, 'Founder');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));

    const [, callbacks] = createWorkspace.mock.calls[0];
    act(() => callbacks.onSuccess(CREATED));

    expect(addAgent).toHaveBeenCalledWith(
      {
        teamId: 'team_1',
        draft: expect.objectContaining({ name: 'Juno' }) as unknown,
      },
      expect.anything(),
    );
    expect(navigate).not.toHaveBeenCalled();

    addAgent.mock.calls[0][1].onSuccess();

    expect(navigate).toHaveBeenCalledWith('/w/acme-inc/inbox', {
      replace: true,
    });
    expect(wasCreatedHere('acme-inc')).toBe(true);
  });

  it('tries only the agent again when that is what failed', async () => {
    const user = userEvent.setup();
    renderPage();

    await reachSurvey(user);
    await chooseRole(user, 'Founder');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));
    act(() => createWorkspace.mock.calls[0][1].onSuccess(CREATED));
    addState.error = new Error('The agent couldn’t be created.');
    act(() => addAgent.mock.calls[0][1].onError());

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The agent couldn’t be created.',
    );
    expect(
      screen.queryByRole('button', { name: 'Back' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create agent' }));

    expect(createWorkspace).toHaveBeenCalledTimes(1);
    expect(addAgent).toHaveBeenCalledTimes(2);
  });
});
