import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { addTeamMember } from '@/lib/api';
import { teamSettingsPath } from '@/lib/settings';
import { daysAgo } from '@/mocks/clock';
import { GROWTH_ID, PLATFORM_ID, SLUG, world } from '@/mocks/world';
import { withAgents } from '@/mocks/world/agents';
import { membersWorld } from '@/mocks/world/members';
import { PRIYA } from '@/mocks/world/people';
import { choice, type PageArgs, pageStory } from '@/stories/application';
import type { Interaction } from '@/stories/interaction';

type GeneralArgs = {
  readonly team: string;
};

const FAILED = 'Sorry, that could not be saved. Please try again.';

const openAdd: Interaction = async (screen, user) => {
  await user.click(await screen.findByRole('button', { name: 'Add a member' }));
};

const addPriya: Interaction = async (screen, user) => {
  await openAdd(screen, user);
  await user.click(await screen.findByRole('menuitem', { name: /Priya Nair/ }));
};

const makeMayaAdmin: Interaction = async (screen, user) => {
  await user.click(
    await screen.findByRole('button', { name: 'Role of Maya Chen' }),
  );
  await user.click(await screen.findByRole('menuitemradio', { name: 'Admin' }));
};

const pngImage = async (): Promise<File> => {
  const canvas = new OffscreenCanvas(8, 8);
  canvas.getContext('2d')?.fillRect(0, 0, 8, 8);
  const blob = await canvas.convertToBlob({ type: 'image/png' });

  return new File([blob], 'avatar.png', { type: 'image/png' });
};

const chooseMiloForIncidents: Interaction = async (screen, user) => {
  await user.click(
    await screen.findByRole('button', { name: /^Default agent for Incidents/ }),
  );
  await user.click(await screen.findByRole('menuitemradio', { name: 'Milo' }));
};

const naming = (key: string, agent: string) => {
  const { lines } = world();
  lines[PLATFORM_ID] = lines[PLATFORM_ID]?.map((line) =>
    line.key === key ? { ...line, defaultAgent: agent } : line,
  );
};

const showsFailure = async () => {
  await waitFor(() => expect(screen.getByText(FAILED)).toBeVisible());
};

const meta = {
  title: 'Settings/Team/General',
  ...pageStory<GeneralArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ team }) => teamSettingsPath(SLUG, team, 'general'),
    args: { team: PLATFORM_ID },
    argTypes: {
      team: choice('Team', {
        [PLATFORM_ID]: 'Platform',
        [GROWTH_ID]: 'Growth',
      }),
    },
  }),
} satisfies Meta<PageArgs & GeneralArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const General: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Maya Chen')).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Add a member' }),
    ).toBeVisible();
  },
};

export const Growth: Story = {
  args: { team: GROWTH_ID },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Priya Nair')).toBeVisible();
    await expect(canvas.queryByText('Maya Chen')).toBeNull();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading members' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load members.'),
    ).toBeVisible();
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Maya Chen')).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Add a member' }),
    ).toBeNull();
  },
};

export const AddingAMember: Story = {
  play: async ({ userEvent }) => {
    await openAdd(screen, userEvent);
    const priya = await screen.findByRole('menuitem', { name: /Priya Nair/ });
    await waitFor(() => expect(priya).toBeVisible());
    await expect(within(priya).getByText('priya.nair@acme.dev')).toBeVisible();
    await expect(
      screen.getByRole('menuitem', { name: 'Invite someone new' }),
    ).toBeVisible();
  },
};

export const OnlySuspendedPeopleLeft: Story = {
  beforeEach: () => {
    const onTheTeam = new Set(
      (world().members[PLATFORM_ID] ?? []).map((each) => each.id),
    );

    for (const person of membersWorld().people) {
      if (!onTheTeam.has(person.id)) {
        person.suspendedAt = daysAgo(1);
      }
    }
  },
  play: async ({ userEvent }) => {
    await openAdd(screen, userEvent);
    const text = await screen.findByText(
      'Everyone else in the workspace is suspended.',
    );
    await waitFor(() => expect(text).toBeVisible());
    await expect(screen.queryByRole('menuitem', { name: /@/ })).toBeNull();
  },
};

export const MemberAdded: Story = {
  play: async ({ canvas, userEvent }) => {
    await addPriya(screen, userEvent);
    await expect(await canvas.findByText('Priya Nair')).toBeVisible();
    await waitFor(() =>
      expect(
        canvas.getByRole('button', { name: 'Add a member' }),
      ).toBeEnabled(),
    );
  },
};

export const AddedMeanwhile: Story = {
  play: async ({ canvas, userEvent }) => {
    await openAdd(screen, userEvent);
    const priya = await screen.findByRole('menuitem', { name: /Priya Nair/ });
    await addTeamMember({
      path: { teamId: PLATFORM_ID },
      body: { userId: PRIYA.id },
      throwOnError: true,
    });

    await userEvent.click(priya);

    await expect(
      await screen.findByText('Platform already includes this person.'),
    ).toBeVisible();
    await expect(await canvas.findByText('Priya Nair')).toBeVisible();
  },
};

export const AddingAMemberFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await addPriya(screen, userEvent);
    await showsFailure();
    await expect(canvas.queryByText('Priya Nair')).toBeNull();
  },
};

export const InvitingSomeoneNew: Story = {
  play: async ({ userEvent }) => {
    await openAdd(screen, userEvent);
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Invite someone new' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Invite people',
    });
    await waitFor(() => expect(dialog).toBeVisible());
  },
};

export const RoleChanged: Story = {
  play: async ({ canvas, userEvent }) => {
    await makeMayaAdmin(screen, userEvent);
    await waitFor(() =>
      expect(
        canvas.getByRole('button', { name: 'Role of Maya Chen' }),
      ).toHaveTextContent('Admin'),
    );
  },
};

export const ChangingARoleFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await makeMayaAdmin(screen, userEvent);
    await showsFailure();
    await expect(
      canvas.getByRole('button', { name: 'Role of Maya Chen' }),
    ).toHaveTextContent('Member');
  },
};

export const AvatarChanged: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.upload(
      await canvas.findByLabelText('Avatar image for Platform'),
      await pngImage(),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole('button', { name: 'Change avatar for Platform' }),
      ).toHaveAttribute('aria-haspopup', 'menu'),
    );
  },
};

export const DefaultAgents: Story = {
  beforeEach: () => {
    withAgents();
    naming('delivery', 'juno');
  },
  play: async ({ canvas }) => {
    const agents = await canvas.findByRole('list', { name: 'Default agents' });
    await expect(await within(agents).findByText('Juno')).toBeVisible();
    await expect(
      within(agents).getByText('Managed in Terraform'),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: /^Default agent for Delivery/ }),
    ).toBeNull();
    await expect(
      canvas.getByRole('button', { name: /^Default agent for Incidents/ }),
    ).toHaveTextContent('None');
  },
};

export const DefaultAgentsAndTerraform: Story = {
  ...DefaultAgents,
  play: async ({ canvas, userEvent }) => {
    await canvas.findByRole('list', { name: 'Default agents' });
    await userEvent.hover(
      canvas.getByRole('img', { name: 'More information' }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(/the next apply replaces your choice\.$/, {
          selector: '[data-slot="tooltip-content"]',
        }),
      ).toBeVisible(),
    );
  },
};

export const DefaultAgentsForAMember: Story = {
  ...DefaultAgents,
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Juno')).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: /^Default agent for/ }),
    ).toBeNull();
  },
};

export const DefaultAgentGone: Story = {
  beforeEach: () => {
    withAgents();
    naming('incidents', 'ada');
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'This team has no agent ada, so people get the questions.',
      ),
    ).toBeVisible();
  },
};

export const ChoosingADefaultAgent: Story = {
  ...DefaultAgents,
  play: async ({ canvas, userEvent }) => {
    await chooseMiloForIncidents(screen, userEvent);
    await waitFor(() =>
      expect(
        canvas.getByRole('button', { name: /^Default agent for Incidents/ }),
      ).toHaveTextContent('Milo'),
    );
  },
};

export const ChoosingADefaultAgentFails: Story = {
  ...DefaultAgents,
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await chooseMiloForIncidents(screen, userEvent);
    await showsFailure();
    await waitFor(() =>
      expect(
        canvas.getByRole('button', { name: /^Default agent for Incidents/ }),
      ).toHaveTextContent('None'),
    );
  },
};
