import type { Meta, StoryObj } from '@storybook/react-vite';
import { delay } from 'msw';
import { expect, screen, waitFor, within } from 'storybook/test';

import { acceptInvite } from '@/lib/api';
import { MEMBER_SHOWS, membersPath, SHOW_PARAM } from '@/lib/members';
import { api, noContent, notFound, problem } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { SLUG } from '@/mocks/world';
import { membersWorld } from '@/mocks/world/members';
import { TOM } from '@/mocks/world/people';
import {
  oidcTrust,
  settingsWorld,
  SIGNED_IN,
  workspaceToken,
} from '@/mocks/world/settings';
import { choice, type PageArgs, pageStory } from '@/stories/application';
import type { Interaction } from '@/stories/interaction';

type Filter = 'everyone' | (typeof MEMBER_SHOWS)[number]['value'];

type MembersArgs = {
  readonly filter: Filter;
};

const FAILED = 'Sorry, that could not be saved. Please try again.';

const INVITED =
  'jordan.lee@acme.dev, maya.chen@acme.dev, ines.costa@acme.dev, bounce@acme.dev';

const openInvite: Interaction = async (screen, user) => {
  const invite = await screen.findByRole('button', { name: 'Invite people' });
  await waitFor(() => expect(invite).toBeEnabled());
  await user.click(invite);
  const dialog = await screen.findByRole('dialog', { name: 'Invite people' });
  await waitFor(() => expect(dialog).toBeVisible());
};

const invite: Interaction = async (screen, user) => {
  await openInvite(screen, user);
  await user.type(
    await screen.findByRole('textbox', { name: 'Email addresses' }),
    INVITED,
  );
  await user.click(screen.getByRole('button', { name: 'Send invites' }));
};

const openChangeRole: Interaction = async (screen, user) => {
  await user.click(
    await screen.findByRole('button', { name: 'Actions for Maya Chen' }),
  );
  await user.click(
    await screen.findByRole('menuitem', { name: 'Change role' }),
  );
};

const makeMayaAdmin: Interaction = async (screen, user) => {
  await openChangeRole(screen, user);
  (await screen.findByRole('menuitemradio', { name: 'Admin' })).focus();
  await user.keyboard('{Enter}');
};

/**
 * A menu that has faded out gives the focus back. A play is quick enough to end
 * the dialog's work before that. A person is not.
 */
const menuIsGone = () =>
  waitFor(() =>
    expect(
      screen.queryByRole('menu', { hidden: true }),
    ).not.toBeInTheDocument(),
  );

const askToSuspend: Interaction = async (screen, user) => {
  await user.click(
    await screen.findByRole('button', { name: 'Actions for Tom Becker' }),
  );
  await user.click(await screen.findByRole('menuitem', { name: 'Suspend' }));
  await menuIsGone();
};

const suspend: Interaction = async (screen, user) => {
  await askToSuspend(screen, user);
  const confirm = within(
    await screen.findByRole('dialog', { name: 'Suspend Tom Becker?' }),
  ).getByRole('button', { name: 'Suspend' });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
};

const actOnInvite =
  (action: string): Interaction =>
  async (screen, user) => {
    await user.click(
      await screen.findByRole('button', {
        name: 'Actions for jordan.lee@acme.dev',
      }),
    );
    await user.click(await screen.findByRole('menuitem', { name: action }));
  };

const rowOf = (element: HTMLElement): HTMLElement => {
  const row = element.closest('li');
  if (!row) throw new Error('The member is not in a row');
  return row;
};

const typeAddresses = async (
  dialog: HTMLElement,
  user: Parameters<Interaction>[1],
  addresses: string,
) => {
  await user.click(
    within(dialog).getByRole('textbox', { name: 'Email addresses' }),
  );
  await user.paste(addresses);
};

const openedInvite = async (user: Parameters<Interaction>[1]) => {
  await expect(await screen.findByText('jordan.lee@acme.dev')).toBeVisible();
  await openInvite(screen, user);
  return screen.getByRole('dialog', { name: 'Invite people' });
};

const showsFailure = async () => {
  await waitFor(() => expect(screen.getAllByText(FAILED)[0]).toBeVisible());
};

const meta = {
  title: 'Settings/Workspace/Members',
  ...pageStory<MembersArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ filter }) =>
      filter === 'everyone'
        ? membersPath(SLUG)
        : `${membersPath(SLUG)}?${SHOW_PARAM}=${filter}`,
    args: { filter: 'everyone' },
    argTypes: {
      filter: choice('Filter', {
        everyone: 'Everyone',
        ...Object.fromEntries(
          MEMBER_SHOWS.map((each) => [each.value, each.label]),
        ),
      }),
    },
  }),
} satisfies Meta<PageArgs & MembersArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const shows = (filter: Filter, shown: string, hidden: string): Story => ({
  args: { filter },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(shown)).toBeVisible();
    await expect(canvas.queryByText(hidden)).toBeNull();
  },
});

export const Members: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Tom Becker')).toBeVisible();
    await expect(await canvas.findByText('jordan.lee@acme.dev')).toBeVisible();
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
    await expect(
      canvas.getByText('Couldn’t load pending invites.'),
    ).toBeVisible();
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Select an item to open it.'),
    ).toBeVisible();
    await expect(canvas.queryByText('Tom Becker')).toBeNull();
  },
};

export const Owners = shows('owner', 'Sam Rivera', 'Priya Nair');

export const Admins = shows('admin', 'Priya Nair', 'Maya Chen');

export const OnlyMembers = shows('member', 'Maya Chen', 'Priya Nair');

export const PendingInvites = shows(
  'invited',
  'jordan.lee@acme.dev',
  'Tom Becker',
);

export const InvitingPeople: Story = {
  play: async ({ userEvent }) => {
    await openInvite(screen, userEvent);
  },
};

export const InvitesSent: Story = {
  play: async ({ userEvent }) => {
    await invite(screen, userEvent);
    await expect(
      await screen.findByText(
        '1 invited · 1 resent · 1 already in the workspace · 1 not sent',
      ),
    ).toBeVisible();
  },
};

export const InvitingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ userEvent }) => {
    await invite(screen, userEvent);
    await showsFailure();
    await expect(
      screen.getByRole('dialog', { name: 'Invite people' }),
    ).toBeVisible();
  },
};

export const ChangingARole: Story = {
  play: async ({ userEvent }) => {
    await openChangeRole(screen, userEvent);
    const admin = await screen.findByRole('menuitemradio', { name: 'Admin' });
    await waitFor(() => expect(admin).toBeVisible());
  },
};

export const RoleChanged: Story = {
  play: async ({ canvas, userEvent }) => {
    await makeMayaAdmin(screen, userEvent);
    const maya = rowOf(await canvas.findByText('Maya Chen'));
    await waitFor(() => expect(within(maya).getByText('Admin')).toBeVisible());
  },
};

export const ChangingTheRoleOfSomeoneAboveYouFails: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText('Priya Nair');
    const me = membersWorld().people.find((each) => each.id === SIGNED_IN.id);
    if (me) me.role = 'admin';

    await userEvent.click(
      await canvas.findByRole('button', { name: 'Actions for Priya Nair' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Change role' }),
    );
    const member = await screen.findByRole('menuitemradio', { name: 'Member' });
    await waitFor(() => expect(member).toBeVisible());
    member.focus();
    await userEvent.keyboard('{Enter}');

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Make Priya Nair a member?' }),
    );
    const confirm = dialog.getByRole('button', { name: 'Change role' });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(dialog.getByRole('alert')).toHaveTextContent(
        'You can only set roles for people below you.',
      ),
    );
    await waitFor(() =>
      expect(
        within(rowOf(canvas.getByText('Priya Nair'))).getByText('Admin'),
      ).toBeVisible(),
    );
  },
};

export const ChangingARoleFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await makeMayaAdmin(screen, userEvent);
    await showsFailure();
    await waitFor(() =>
      expect(
        within(rowOf(canvas.getByText('Maya Chen'))).queryByText('Admin'),
      ).toBeNull(),
    );
  },
};

export const ConfirmingASuspension: Story = {
  play: async ({ userEvent }) => {
    await askToSuspend(screen, userEvent);
    const dialog = await screen.findByRole('dialog', {
      name: 'Suspend Tom Becker?',
    });
    await waitFor(() => expect(dialog).toBeVisible());
  },
};

const giveTomAccess = () => {
  settingsWorld().tokens.push(
    workspaceToken('nightly', {
      description: 'Applies acme/infra every night',
      scopes: ['configure', 'secrets'],
      issuedBy: TOM.id,
    }),
    workspaceToken('reports', { issuedBy: TOM.id, expiresAt: null }),
  );
};

export const ConfirmingASuspensionWithTokens: Story = {
  play: async ({ userEvent }) => {
    giveTomAccess();
    settingsWorld().oidcTrusts.push(
      oidcTrust('infra-nightly', {
        createdBy: { id: TOM.id, name: TOM.name },
      }),
    );
    await askToSuspend(screen, userEvent);
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Suspend Tom Becker?' }),
    );
    await waitFor(() =>
      expect(dialog.getByText('infra-nightly')).toBeVisible(),
    );
  },
};

export const SuspendingSomebodyWhoInvitedAnAdmin: Story = {
  beforeEach: () => {
    for (const each of membersWorld().invites) {
      if (each.role === 'admin') {
        each.invitedBy = { id: TOM.id, name: TOM.name, image: TOM.image };
      }
    }
  },
  play: async ({ userEvent }) => {
    await askToSuspend(screen, userEvent);
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Suspend Tom Becker?' }),
    );
    await expect(
      await dialog.findByRole('checkbox', {
        name: 'Revoke alex.morgan@acme.dev',
      }),
    ).toBeChecked();
    await expect(
      dialog.getByRole('checkbox', {
        name: 'Revoke dana.wright@contractors.io',
      }),
    ).not.toBeChecked();
    await expect(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 invite' }),
    ).toBeEnabled();
  },
};

export const RevokingAnInviteWhileSuspending: Story = {
  play: async ({ userEvent }) => {
    await askToSuspend(screen, userEvent);
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Suspend Tom Becker?' }),
    );
    await userEvent.click(
      await dialog.findByRole('checkbox', {
        name: 'Revoke dana.wright@contractors.io',
      }),
    );
    await expect(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 invite' }),
    ).toBeEnabled();
  },
};

export const ATokenThatCannotBeRevoked: Story = {
  beforeEach: () => {
    useHandlers(
      api.delete('/v1/resources/tokens/:id', ({ params }) => {
        if (params.id === 'token_nightly') {
          return problem(409, 'Token nightly has changed.');
        }

        const store = settingsWorld();
        store.tokens = store.tokens.filter((each) => each.id !== params.id);
        return noContent();
      }),
    );
  },
  play: async ({ userEvent }) => {
    giveTomAccess();
    await askToSuspend(screen, userEvent);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Suspend and revoke 2 tokens',
      }),
    );
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Tom Becker is suspended' }),
    );
    const message = dialog.getByRole('alert');
    await expect(message).toHaveTextContent(
      'Tom Becker is suspended, but nightly still works. Try again.',
    );
    await expect(message).toHaveFocus();
    await expect(
      dialog.getByRole('button', { name: 'Revoke 1 token' }),
    ).toBeEnabled();
  },
};

export const WhileSuspending: Story = {
  beforeEach: () => {
    useHandlers(
      api.delete('/v1/resources/tokens/:id', async () => {
        await delay('infinite');
        return noContent();
      }),
    );
  },
  play: async ({ userEvent }) => {
    giveTomAccess();
    await askToSuspend(screen, userEvent);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Suspend and revoke 2 tokens',
      }),
    );
    await expect(
      await screen.findByRole('button', { name: 'Suspending…' }),
    ).toBeDisabled();
    await expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  },
};

const pickRole = async (
  user: Parameters<Interaction>[1],
  name: string,
  role: string,
) => {
  await user.click(
    await screen.findByRole('button', { name: `Actions for ${name}` }),
  );
  await user.click(
    await screen.findByRole('menuitem', { name: 'Change role' }),
  );
  (await screen.findByRole('menuitemradio', { name: role })).focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
};

export const LoweringYourOwnRole: Story = {
  play: async ({ canvas, userEvent }) => {
    await pickRole(userEvent, 'Priya Nair', 'Owner');
    await waitFor(() =>
      expect(
        within(rowOf(canvas.getByText('Priya Nair'))).getByText('Owner'),
      ).toBeVisible(),
    );
    await pickRole(userEvent, 'Sam Rivera', 'Member');
    const dialog = await screen.findByRole('dialog', {
      name: 'Make yourself a member?',
    });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(dialog).toHaveTextContent(
      'Only another owner can restore your role.',
    );
  },
};

export const TokensThatCannotBeChecked: Story = {
  beforeEach: () => {
    useHandlers(
      api.get('/v1/resources/workspaces/:workspaceId/tokens', () => notFound()),
    );
  },
  play: async ({ userEvent }) => {
    await askToSuspend(screen, userEvent);
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Suspend Tom Becker?' }),
    );
    await waitFor(
      () => expect(dialog.getByText('Couldn’t check tokens.')).toBeVisible(),
      { timeout: 10_000 },
    );
    await expect(dialog.getByRole('button', { name: 'Suspend' })).toBeEnabled();
  },
};

export const SuspendingSomebodyWithTokens: Story = {
  play: async ({ canvas, userEvent }) => {
    giveTomAccess();
    await askToSuspend(screen, userEvent);
    await userEvent.click(
      await within(
        await screen.findByRole('dialog', { name: 'Suspend Tom Becker?' }),
      ).findByRole('button', { name: 'Suspend and revoke 2 tokens' }),
    );
    await expect(
      await canvas.findByRole('heading', { name: 'Suspended' }),
    ).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(
      settingsWorld().tokens.some((each) => each.issuedBy === TOM.id),
    ).toBe(false);
  },
};

export const ASuspendedMember: Story = {
  play: async ({ canvas, userEvent }) => {
    await suspend(screen, userEvent);
    await expect(
      await canvas.findByRole('heading', { name: 'Suspended' }),
    ).toBeVisible();
    await expect(
      within(canvas.getByRole('list', { name: 'Suspended' })).getByText(
        'Tom Becker',
      ),
    ).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  },
};

export const SuspendingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await suspend(screen, userEvent);
    await showsFailure();
    // The dialog stays open and hides the page behind it from roles.
    await expect(
      canvas.queryByRole('heading', { name: /^Suspended/, hidden: true }),
    ).toBeNull();
  },
};

export const ResendingAnInvite: Story = {
  play: async ({ canvas, userEvent }) => {
    await actOnInvite('Resend invite')(screen, userEvent);
    await expect(await canvas.findByText('Resent')).toBeVisible();
    await expect(
      within(rowOf(canvas.getByText('jordan.lee@acme.dev'))).getByRole(
        'status',
      ),
    ).toHaveTextContent('Resent');
  },
};

export const ResendingAnAcceptedInviteFails: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText('jordan.lee@acme.dev');
    await acceptInvite({
      path: { token: 'invite_platform' },
      throwOnError: true,
    });

    await actOnInvite('Resend invite')(screen, userEvent);

    await expect(
      await screen.findByText('This invite has already been accepted.'),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        within(
          canvas.getByRole('list', { name: 'Pending invites' }),
        ).queryByText('jordan.lee@acme.dev'),
      ).toBeNull(),
    );
  },
};

export const ResendingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await actOnInvite('Resend invite')(screen, userEvent);
    await showsFailure();
    await expect(canvas.queryByText('Resent')).toBeNull();
  },
};

export const RevokingAnInvite: Story = {
  play: async ({ canvas, userEvent }) => {
    await actOnInvite('Revoke invite')(screen, userEvent);
    await waitFor(() =>
      expect(canvas.queryByText('jordan.lee@acme.dev')).toBeNull(),
    );
    await expect(
      within(
        canvas.getByRole('list', { name: 'Pending invites' }),
      ).getAllByRole('listitem'),
    ).toHaveLength(3);
  },
};

export const RevokingAnAcceptedInviteFails: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText('jordan.lee@acme.dev');
    await acceptInvite({
      path: { token: 'invite_platform' },
      throwOnError: true,
    });

    await actOnInvite('Revoke invite')(screen, userEvent);

    await expect(
      await screen.findByText('This invite has already been accepted.'),
    ).toBeVisible();
  },
};

export const RevokingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await actOnInvite('Revoke invite')(screen, userEvent);
    await showsFailure();
    await expect(canvas.getByText('jordan.lee@acme.dev')).toBeVisible();
  },
};

export const InvitingIsNoLongerAllowed: Story = {
  play: async ({ userEvent }) => {
    const dialog = await openedInvite(userEvent);
    useHandlers(api.post('/workspaces/:slug/invites', () => notFound()));

    await typeAddresses(dialog, userEvent, 'ada@acme.dev');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Send invites' }),
    );

    await expect(
      await screen.findByText(
        'You no longer have permission to invite people to this workspace.',
      ),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('textbox', { name: 'Email addresses' }),
    ).toHaveValue('ada@acme.dev');
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Send invites' }),
      ).toBeEnabled(),
    );
  },
};

export const InvitingAgainStartsAfresh: Story = {
  play: async ({ canvas, userEvent }) => {
    let dialog = await openedInvite(userEvent);
    await typeAddresses(dialog, userEvent, 'ada@acme.dev');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Send invites' }),
    );
    const done = await within(dialog).findByRole('button', { name: 'Done' });
    await expect(done).toHaveFocus();
    await expect(
      within(dialog).getByRole('heading', { name: '1 invited' }),
    ).toBeVisible();

    await userEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(
      await within(
        canvas.getByRole('list', { name: 'Pending invites' }),
      ).findByText('ada@acme.dev'),
    ).toBeVisible();

    await openInvite(screen, userEvent);
    dialog = screen.getByRole('dialog', { name: 'Invite people' });
    await expect(
      within(dialog).getByRole('heading', { name: 'Invite people' }),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('textbox', { name: 'Email addresses' }),
    ).toHaveValue('');
  },
};

export const SendingInvites: Story = {
  beforeEach: () => {
    useHandlers(
      api.post('/workspaces/:slug/invites', async () => {
        await delay('infinite');
        return noContent();
      }),
    );
  },
  play: async ({ userEvent }) => {
    const dialog = await openedInvite(userEvent);
    await typeAddresses(dialog, userEvent, 'ada@acme.dev');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Send invites' }),
    );
    await within(dialog).findByRole('button', { name: 'Sending…' });

    await expect(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    ).toBeDisabled();
    await expect(
      within(dialog).queryByRole('button', { name: 'Close' }),
    ).toBeNull();

    await userEvent.keyboard('{Escape}');

    await expect(screen.getByRole('dialog')).toBeVisible();
  },
};

export const TooManyAddresses: Story = {
  play: async ({ userEvent }) => {
    const dialog = await openedInvite(userEvent);
    await typeAddresses(
      dialog,
      userEvent,
      Array.from({ length: 51 }, (_, at) => `person${at}@acme.dev`).join(', '),
    );

    await expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'You entered 51 addresses. You can invite up to 50 people at a time.',
    );
    await expect(
      within(dialog).getByRole('button', { name: 'Send invites' }),
    ).toBeDisabled();
  },
};
