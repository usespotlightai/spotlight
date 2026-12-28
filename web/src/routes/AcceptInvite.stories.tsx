import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen } from 'storybook/test';

import { acceptInvite } from '@/lib/api';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type InviteArgs = {
  readonly invite: string;
};

const meta = {
  title: 'Auth/Accept invite',
  ...pageStory<InviteArgs>({
    states: ['data', 'error'],
    at: ({ invite }) => `/invites/${invite}`,
    args: { invite: 'invite_sam' },
    argTypes: {
      invite: choice('Invite', {
        invite_sam: 'For you, on two teams',
        invite_admin: 'As an admin, on no team',
        invite_left: 'From a former admin',
        invite_deleted: 'From someone who has left',
        invite_platform: 'For another account',
        invite_unknown: 'Not found',
        invite_accepted: 'Already accepted',
        invite_revoked: 'Revoked',
        invite_expired: 'Expired',
      }),
    },
  }),
} satisfies Meta<PageArgs & InviteArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const shows = (invite: string, heading: string, text: string): Story => ({
  args: { invite },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: heading }),
    ).toBeVisible();
    await expect(canvas.getByText(text)).toBeVisible();
  },
});

export const AcceptInvite: Story = {
  name: 'Accept invite',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Priya Nair invited you to Acme',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Accept invitation' }),
    ).toBeEnabled();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the invitation.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

export const SignedOut: Story = {
  args: { account: 'signed-out' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Priya Nair invited you to Acme',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeVisible();
  },
};

export const AsAnAdminOnNoTeam = shows(
  'invite_admin',
  'Sam Rivera invited you to Acme',
  'You’ll join Spotlight as a workspace admin.',
);

export const FromAFormerAdmin = shows(
  'invite_left',
  'Tom Becker invited you to Acme',
  'You’ll join Spotlight as a workspace member.',
);

export const FromSomeoneWhoHasLeft = shows(
  'invite_deleted',
  'Someone who has left invited you to Acme',
  'You’ll join Spotlight as a workspace member.',
);

export const ForAnotherAccount: Story = {
  args: { invite: 'invite_platform' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'This invitation isn’t for sam@example.com. Sign in with the invited address.',
      ),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Accept invitation' }),
    ).toBeNull();
  },
};

export const NotFound = shows(
  'invite_unknown',
  'Invitation link doesn’t work',
  'This invitation may have been revoked or the link may be incomplete. Request a new invitation.',
);

export const AlreadyAccepted = shows(
  'invite_accepted',
  'Sam Rivera invited you to Acme',
  'This invitation has already been accepted.',
);

export const Revoked = shows(
  'invite_revoked',
  'Sam Rivera invited you to Acme',
  'This invitation is revoked.',
);

export const Expired = shows(
  'invite_expired',
  'Priya Nair invited you to Acme',
  'This invitation has expired. Request a new one.',
);

export const Accepting: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Accept invitation' }),
    );
    await expect(
      await canvas.findByRole('heading', { name: 'Inbox' }),
    ).toBeVisible();
  },
};

export const AcceptFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Accept invitation' }),
    );
    await expect(
      await screen.findByText(
        'Sorry, that could not be saved. Please try again.',
      ),
    ).toBeVisible();
  },
};

export const AcceptedMeanwhile: Story = {
  play: async ({ canvas, userEvent }) => {
    const accept = await canvas.findByRole('button', {
      name: 'Accept invitation',
    });
    await acceptInvite({ path: { token: 'invite_sam' }, throwOnError: true });

    await userEvent.click(accept);

    await expect(
      await screen.findByText('This invite has already been accepted.'),
    ).toBeVisible();
    await expect(
      await canvas.findByText('This invitation has already been accepted.'),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Accept invitation' }),
    ).toBeNull();
  },
};

export const SignInFails: Story = {
  args: { account: 'signed-out', actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Continue with GitHub' }),
    );
    await expect(
      await screen.findByText('Sign-in failed. Try again.'),
    ).toBeVisible();
  },
};
