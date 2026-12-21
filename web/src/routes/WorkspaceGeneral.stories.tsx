import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { workspaceGeneralPath } from '@/lib/settings';
import { SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const AT = workspaceGeneralPath(SLUG);

const CHANGE = 'Change the avatar of Acme';

const LOADING = 'Loading the workspace name';

const meta = {
  title: 'Settings/Workspace/General',
  ...pageStory({
    states: ['data', 'empty', 'loading', 'error'],
    at: AT,
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const showsTheName: NonNullable<Story['play']> = async ({ canvas }) => {
  await expect(await canvas.findByText('Workspace name')).toBeVisible();
  await waitFor(() =>
    expect(canvas.queryByRole('status', { name: LOADING })).toBeNull(),
  );
  await expect(canvas.queryByRole('alert')).toBeNull();
};

const pngImage = async (): Promise<File> => {
  const canvas = new OffscreenCanvas(8, 8);
  canvas.getContext('2d')?.fillRect(0, 0, 8, 8);
  const blob = await canvas.convertToBlob({ type: 'image/png' });

  return new File([blob], 'avatar.png', { type: 'image/png' });
};

export const General: Story = {
  play: async (context) => {
    await showsTheName(context);
    await expect(
      context.canvas.getByRole('button', { name: CHANGE }),
    ).toBeVisible();
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async (context) => {
    await showsTheName(context);
    await expect(
      context.canvas.queryByRole('button', { name: CHANGE }),
    ).toBeNull();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: showsTheName,
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: LOADING }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The workspace could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

export const AvatarChangedAndRemoved: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.upload(
      await canvas.findByLabelText('Avatar image for Acme'),
      await pngImage(),
    );
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: CHANGE })).toHaveAttribute(
        'aria-haspopup',
        'menu',
      ),
    );
    await userEvent.click(canvas.getByRole('button', { name: CHANGE }));
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Remove' }),
    );
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: CHANGE })).not.toHaveAttribute(
        'aria-haspopup',
      ),
    );
  },
};

export const ChangingTheAvatarFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.upload(
      await canvas.findByLabelText('Avatar image for Acme'),
      await pngImage(),
    );
    await waitFor(() =>
      expect(
        screen.getByText('Sorry, that could not be saved. Please try again.'),
      ).toBeVisible(),
    );
  },
};
