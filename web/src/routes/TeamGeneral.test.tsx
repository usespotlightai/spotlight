import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LineResponseDto } from '@/lib/api';
import { teamAgent } from '@/mocks/world/agents';
import { TeamGeneral } from '@/routes/TeamGeneral';
import { partial } from '@/test/partial';

const workspace = vi.fn();
const members = vi.fn();
const everyone = vi.fn();
const changeRole = vi.fn();
const invite = vi.fn();
const add = vi.fn();
const adding = vi.fn();
const lines = vi.fn();
const agents = vi.fn();
const chooseAgent = vi.fn();
const linesFailing = vi.fn<() => boolean>();
const refetchLines = vi.fn();

const settingsFailing = vi.fn<(...args: unknown[]) => boolean>();
const membersFailing = vi.fn<(...args: unknown[]) => boolean>();
const refetchSettings = vi.fn();
const refetchMembers = vi.fn();

const query = (
  data: unknown,
  failing = false,
  refetch: () => void = vi.fn(),
) => ({
  data,
  isPending: data === undefined,
  errorUpdateCount: failing ? 1 : 0,
  isFetching: false,
  refetch,
});

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => query(workspace(), settingsFailing(), refetchSettings),
}));

vi.mock('@/hooks/api/useMembers', () => ({
  useMembers: () => query(members(), membersFailing(), refetchMembers),
}));

vi.mock('@/hooks/api/useWorkspaceMembers', () => ({
  useWorkspaceMembers: () => query(everyone()),
}));

vi.mock('@/hooks/api/useAddTeamMember', () => ({
  useAddTeamMember: () => ({
    mutate: add,
    reset: vi.fn(),
    isPending: false,
    isError: adding() === 'failed',
  }),
}));

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => query(lines(), linesFailing(), refetchLines),
}));

vi.mock('@/hooks/api/useAgents', () => ({
  useAgents: () => query(agents()),
}));

vi.mock('@/hooks/api/useChooseDefaultAgent', () => ({
  useChooseDefaultAgent: () => ({ mutate: chooseAgent }),
}));

vi.mock('@/hooks/api/useAvatar', () => ({
  useTeamAvatar: () => ({
    mutate: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
    variables: undefined,
  }),
}));

vi.mock('@/hooks/api/useInviteToWorkspace', () => ({
  useInviteToWorkspace: () => ({
    mutate: invite,
    reset: vi.fn(),
    isPending: false,
    isError: false,
  }),
}));

vi.mock('@/hooks/api/useChangeMemberRole', () => ({
  useChangeMemberRole: () => ({
    mutate: changeRole,
    isPending: false,
    variables: undefined,
  }),
}));

const showing = () =>
  render(
    <MemoryRouter initialEntries={['/w/acme/settings/team/team_1/general']}>
      <Routes>
        <Route
          path="/w/:slug/settings/team/:teamId/general"
          element={<TeamGeneral />}
        />
      </Routes>
    </MemoryRouter>,
  );

const workspaceMember = (
  id: string,
  name: string,
  teams: { id: string; name: string }[],
  suspendedAt: string | null = null,
) => ({
  id,
  name,
  email: `${name.split(' ')[0]?.toLowerCase()}@example.com`,
  image: null,
  role: 'member',
  teams,
  joinedAt: '2026-09-01T09:00:00.000Z',
  suspendedAt,
  assignableRoles: [],
});

const openAdd = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Add a member' }));
  await screen.findByRole('menu');
};

const openRoleOf = async (name: string) => {
  await userEvent.click(
    screen.getByRole('button', { name: `Role of ${name}` }),
  );
  await screen.findByRole('menu');
};

beforeEach(() => {
  workspace.mockReturnValue({
    id: 'ws_1',
    name: 'Acme',
    slug: 'acme',
    role: 'owner',
    teams: [
      { id: 'team_1', name: 'Platform' },
      { id: 'team_2', name: 'Growth' },
    ],
  });
  members.mockReturnValue([
    {
      id: 'user_1',
      name: 'Leon Liang',
      image: null,
      role: 'owner',
      assignableRoles: [],
    },
    {
      id: 'user_2',
      name: 'Ada Lovelace',
      image: null,
      role: 'member',
      assignableRoles: ['owner', 'admin', 'member'],
    },
  ]);
  everyone.mockReturnValue([
    workspaceMember('user_1', 'Leon Liang', [
      { id: 'team_1', name: 'Platform' },
    ]),
    workspaceMember('user_2', 'Ada Lovelace', [
      { id: 'team_1', name: 'Platform' },
    ]),
    workspaceMember('user_3', 'Grace Hopper', [
      { id: 'team_2', name: 'Growth' },
    ]),
    workspaceMember('user_4', 'Lena Park', []),
  ]);
  adding.mockReturnValue('idle');
  lines.mockReturnValue([]);
  agents.mockReturnValue([]);
  chooseAgent.mockReset();
  linesFailing.mockReturnValue(false);
  refetchLines.mockClear();
  settingsFailing.mockReturnValue(false);
  membersFailing.mockReturnValue(false);
  refetchSettings.mockClear();
  refetchMembers.mockClear();
  invite.mockReset();
  add.mockReset();
  changeRole.mockReset();
});

describe('TeamGeneral', () => {
  it('shows the team name without offering to change it', () => {
    showing();

    expect(screen.getByText('Platform')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('lists the members', () => {
    showing();

    expect(
      screen.getByRole('heading', { name: 'Members' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Leon Liang')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
  });

  it('says so when the team has no members', () => {
    members.mockReturnValue([]);
    showing();

    expect(
      screen.getByText('No members yet. Add one to get started.'),
    ).toBeInTheDocument();
  });

  it('shows what each member is in the workspace', () => {
    showing();

    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Role of Ada Lovelace' }),
    ).toHaveTextContent('Member');
  });

  it('sets the role an owner picks', async () => {
    showing();

    await openRoleOf('Ada Lovelace');
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Admin' }));

    expect(changeRole).toHaveBeenCalledWith({
      userId: 'user_2',
      role: 'admin',
    });
  });

  it('leaves the last owner alone', () => {
    showing();

    expect(
      screen.queryByRole('button', { name: 'Role of Leon Liang' }),
    ).not.toBeInTheDocument();
  });

  it('shows a role as plain text where none may be assigned', () => {
    members.mockReturnValue([
      {
        id: 'user_2',
        name: 'Ada Lovelace',
        image: null,
        role: 'member',
        assignableRoles: [],
      },
    ]);
    showing();

    expect(
      screen.queryByRole('button', { name: 'Role of Ada Lovelace' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Member')).toBeInTheDocument();
  });

  it('offers only the roles it was told may be assigned', async () => {
    members.mockReturnValue([
      {
        id: 'user_2',
        name: 'Ada Lovelace',
        image: null,
        role: 'member',
        assignableRoles: ['admin', 'member'],
      },
    ]);
    showing();

    await openRoleOf('Ada Lovelace');

    expect(
      screen.getByRole('menuitemradio', { name: 'Admin' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitemradio', { name: 'Owner' }),
    ).not.toBeInTheDocument();
  });

  it('offers nothing to say where the team is configured', () => {
    showing();

    expect(
      screen.queryByText('Configuration repository'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Move configuration' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the shape of the team while it loads, keeping what never changes', () => {
    workspace.mockReturnValue(undefined);
    members.mockReturnValue(undefined);
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading team name' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Loading members' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Team name')).toBeInTheDocument();
    expect(
      screen.queryByText('No members yet. Add one to get started.'),
    ).not.toBeInTheDocument();
  });

  it('renders nothing where the workspace has no such team', () => {
    workspace.mockReturnValue({ id: 'ws_1', slug: 'acme', teams: [] });
    const { container } = showing();

    expect(container).toBeEmptyDOMElement();
  });

  it('says the team’s settings could not be loaded, and tries again on request', async () => {
    workspace.mockReturnValue(undefined);
    settingsFailing.mockReturnValue(true);
    showing();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the team’s settings.',
    );
    expect(screen.queryByText('Team name')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetchSettings).toHaveBeenCalled();
  });

  it('says the members could not be loaded, rather than that there are none, and tries again on request', async () => {
    members.mockReturnValue(undefined);
    membersFailing.mockReturnValue(true);
    showing();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load members.',
    );
    expect(
      screen.queryByText('No members yet. Add one to get started.'),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetchMembers).toHaveBeenCalled();
  });

  it('says the team has no one yet, leaving adding to the section’s own button', async () => {
    members.mockReturnValue([]);
    showing();

    expect(
      screen.getByText('No members yet. Add one to get started.'),
    ).toBeInTheDocument();

    await openAdd();

    expect(
      screen.getByRole('menuitem', { name: 'Invite someone new' }),
    ).toBeInTheDocument();
  });

  it('offers the workspace’s members who are not on the team yet', async () => {
    showing();

    await openAdd();

    expect(
      screen.getByRole('menuitem', { name: /^Grace Hopper/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: /^Lena Park/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: /^Ada Lovelace/ }),
    ).not.toBeInTheDocument();
  });

  it('adds the member picked to the team', async () => {
    showing();

    await openAdd();
    await userEvent.click(screen.getByRole('menuitem', { name: /^Lena Park/ }));

    expect(add).toHaveBeenCalledWith('user_4');
  });

  it('says so when everyone in the workspace is on the team', async () => {
    everyone.mockReturnValue([
      workspaceMember('user_1', 'Leon Liang', [
        { id: 'team_1', name: 'Platform' },
      ]),
    ]);
    showing();

    await openAdd();

    expect(
      screen.getByText('Everyone in the workspace is on this team.'),
    ).toBeInTheDocument();
  });

  it('leaves out suspended people, and says so when only they are left', async () => {
    everyone.mockReturnValue([
      workspaceMember('user_1', 'Leon Liang', [
        { id: 'team_1', name: 'Platform' },
      ]),
      workspaceMember('user_4', 'Lena Park', [], '2026-09-12T09:00:00.000Z'),
    ]);
    showing();

    await openAdd();

    expect(
      screen.queryByRole('menuitem', { name: /^Lena Park/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Everyone else in the workspace is suspended.'),
    ).toBeInTheDocument();
  });

  it('keeps Add a member after a failed add, with no inline error', () => {
    adding.mockReturnValue('failed');
    showing();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a member' })).toBeEnabled();
  });

  it('invites someone new with this team already chosen', async () => {
    showing();

    await openAdd();
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Invite someone new' }),
    );
    const dialog = await screen.findByRole('dialog');

    expect(
      within(dialog).getByRole('button', { name: 'Teams: Platform' }),
    ).toBeInTheDocument();

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Email addresses' }),
      'ada@example.com',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Send invites' }),
    );

    expect(invite).toHaveBeenCalledWith(
      { emails: ['ada@example.com'], role: 'member', teamIds: ['team_1'] },
      expect.anything(),
    );
  });

  describe('the default agents of its lines', () => {
    const line = (over: Partial<LineResponseDto> = {}) =>
      partial<LineResponseDto>({
        id: 'line_1',
        name: 'Delivery',
        source: null,
        defaultAgent: null,
        ...over,
      });
    const juno = teamAgent('Juno', { teamId: 'team_1' });

    it('are not there for a team without agents', () => {
      lines.mockReturnValue([line()]);
      agents.mockReturnValue([teamAgent('Nova', { teamId: 'team_2' })]);
      showing();

      expect(
        screen.queryByRole('heading', { name: 'Default agents' }),
      ).not.toBeInTheDocument();
    });

    it('are not there while the server does not know them yet', () => {
      const { defaultAgent: _, ...old } = line();
      lines.mockReturnValue([old]);
      agents.mockReturnValue([juno]);
      showing();

      expect(
        screen.queryByRole('heading', { name: 'Default agents' }),
      ).not.toBeInTheDocument();
    });

    it.each([
      { role: 'owner', told: true },
      { role: 'member', told: false },
    ])(
      'tell a workspace $role that an apply can replace the choice: $told',
      async ({ role, told }) => {
        workspace.mockReturnValue({
          id: 'ws_1',
          name: 'Acme',
          slug: 'acme',
          role,
          teams: [{ id: 'team_1', name: 'Platform' }],
        });
        lines.mockReturnValue([line()]);
        agents.mockReturnValue([juno]);
        showing();

        await userEvent.hover(
          screen.getByRole('img', { name: 'More information' }),
        );

        expect(
          await screen.findByText(/^A line’s default agent/),
        ).toHaveTextContent(
          told
            ? /the next apply replaces your choice/
            : /Open tasks don’t change\.$/,
        );
      },
    );

    it('can be chosen, and cleared, from the agents of the team', async () => {
      lines.mockReturnValue([
        line(),
        line({ id: 'line_2', name: 'Incidents', defaultAgent: 'juno' }),
      ]);
      agents.mockReturnValue([juno, teamAgent('Nova', { teamId: 'team_2' })]);
      showing();

      await userEvent.click(
        screen.getByRole('button', { name: /^Default agent for Delivery/ }),
      );
      expect(
        screen.queryByRole('menuitemradio', { name: 'Nova' }),
      ).not.toBeInTheDocument();
      await userEvent.click(
        await screen.findByRole('menuitemradio', { name: 'Juno' }),
      );

      expect(chooseAgent).toHaveBeenCalledWith({
        lineId: 'line_1',
        agent: 'juno',
      });

      await userEvent.click(
        screen.getByRole('button', { name: /^Default agent for Incidents/ }),
      );
      await userEvent.click(
        await screen.findByRole('menuitemradio', { name: 'None' }),
      );

      expect(chooseAgent).toHaveBeenCalledWith({
        lineId: 'line_2',
        agent: null,
      });
    });

    it('say who gets the questions where the line names an agent that is gone', () => {
      lines.mockReturnValue([line({ defaultAgent: 'milo' })]);
      showing();

      expect(
        screen.getByText(
          'This team has no agent milo, so people get the questions.',
        ),
      ).toBeInTheDocument();
    });

    it('say so when they could not be loaded, and try again on request', async () => {
      lines.mockReturnValue(undefined);
      linesFailing.mockReturnValue(true);
      showing();

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Couldn’t load default agents.',
      );

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(refetchLines).toHaveBeenCalled();
    });

    it('only change in Terraform where that manages the line', () => {
      lines.mockReturnValue([
        line({
          defaultAgent: 'juno',
          source: { repository: 'acme/config', path: 'delivery.tf' },
        }),
      ]);
      agents.mockReturnValue([juno]);
      showing();

      expect(screen.getByText('Juno')).toBeInTheDocument();
      expect(screen.getByText('Managed in Terraform')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /^Default agent for Delivery/ }),
      ).not.toBeInTheDocument();
    });
  });

  it('leaves adding people to the workspace’s admins', () => {
    workspace.mockReturnValue({
      id: 'ws_1',
      name: 'Acme',
      slug: 'acme',
      role: 'member',
      teams: [{ id: 'team_1', name: 'Platform' }],
    });
    members.mockReturnValue([]);
    showing();

    expect(
      screen.queryByRole('button', { name: 'Add a member' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('No members yet. Ask an admin to add people.'),
    ).toBeInTheDocument();
  });
});
