import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { emailsPath } from '@/lib/emails';
import { SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';
import type { Interaction } from '@/stories/interaction';

const FAILED = 'Sorry, that could not be saved. Please try again.';

const openAdd: Interaction = async (screen, user) => {
  await user.click(await screen.findByRole('button', { name: 'Add email' }));
};

const add: Interaction = async (screen, user) => {
  await openAdd(screen, user);
  await user.type(
    await screen.findByRole('textbox', { name: 'Email' }),
    'Sam@Slack-Workspace.example',
  );
  await user.keyboard('{Enter}');
};

const openActions: Interaction = async (screen, user) => {
  (
    await screen.findByRole('button', {
      name: 'Actions for sam@contractor.example',
    })
  ).focus();
  await user.keyboard('{Enter}');
};

const resend: Interaction = async (screen, user) => {
  await openActions(screen, user);
  await user.click(
    await screen.findByRole('menuitem', { name: 'Resend verification link' }),
  );
};

const showsFailure = async () => {
  await waitFor(() => expect(screen.getByText(FAILED)).toBeVisible());
};

const meta = {
  title: 'Settings/Account/Emails',
  ...pageStory({ at: emailsPath(SLUG) }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Emails: Story = {
  name: 'Emails',
  play: async ({ canvas }) => {
    const emails = within(await canvas.findByRole('list', { name: 'Emails' }));
    await expect(await emails.findByText('sam@example.com')).toBeVisible();
    await expect(emails.getByText('Sign-in email')).toBeVisible();
    await expect(
      await emails.findByText('sam@contractor.example'),
    ).toBeVisible();
    await expect(
      emails.getByText('sam.rivera@acme-corp.example'),
    ).toBeVisible();
    await expect(emails.getByText('Verified')).toBeVisible();
    await expect(emails.getByText('Verification link expired')).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Add any other email addresses you use/),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading your emails' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load your emails.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

export const AddingAnEmail: Story = {
  play: async ({ userEvent }) => {
    await openAdd(screen, userEvent);
    const dialog = await screen.findByRole('dialog', {
      name: 'Add email address',
    });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(
      within(dialog).getByText(
        'We’ll email you a verification link. Once verified, this address helps Spotlight identify you across connected services.',
      ),
    ).toBeVisible();
  },
};

export const EmailAdded: Story = {
  play: async ({ canvas, userEvent }) => {
    await add(screen, userEvent);
    await expect(
      await canvas.findByText('sam@slack-workspace.example'),
    ).toBeVisible();
    await expect(canvas.getByText('Verification link sent')).toBeVisible();
  },
};

export const AddingTheSignInEmailFails: Story = {
  play: async ({ userEvent }) => {
    await openAdd(screen, userEvent);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Email' }),
      'sam@example.com',
    );
    await userEvent.keyboard('{Enter}');
    await expect(
      await screen.findByText(
        'sam@example.com is your sign-in email. It is not an additional email.',
      ),
    ).toBeVisible();
    await expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue(
      'sam@example.com',
    );
    // The message shows before the emails are read again, and the button says "Sending…" until then.
    await expect(
      await screen.findByRole('button', { name: 'Send verification link' }),
    ).toBeEnabled();
  },
};

export const AddingAnEmailFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await add(screen, userEvent);
    await showsFailure();
    await expect(
      screen.getByRole('dialog', { name: 'Add email address' }),
    ).toBeVisible();
    await expect(canvas.queryByText('sam@slack-workspace.example')).toBeNull();
  },
};

export const ActionsOnAnExpiredLink: Story = {
  play: async ({ userEvent }) => {
    await openActions(screen, userEvent);
    const resend = await screen.findByRole('menuitem', {
      name: 'Resend verification link',
    });
    await waitFor(() => expect(resend).toBeVisible());
    await expect(
      screen.getByRole('menuitem', { name: 'Remove email address' }),
    ).toBeVisible();
  },
};

export const VerificationLinkResent: Story = {
  play: async ({ canvas, userEvent }) => {
    await resend(screen, userEvent);
    await waitFor(() =>
      expect(canvas.queryByText('Verification link expired')).toBeNull(),
    );
    await expect(canvas.getByText('Verification link sent')).toBeVisible();
  },
};

export const ResendingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await resend(screen, userEvent);
    await showsFailure();
    await expect(canvas.getByText('Verification link expired')).toBeVisible();
  },
};

export const EmailRemoved: Story = {
  play: async ({ canvas, userEvent }) => {
    await openActions(screen, userEvent);
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Remove email address' }),
    );
    await waitFor(() =>
      expect(canvas.queryByText('sam@contractor.example')).toBeNull(),
    );
  },
};
