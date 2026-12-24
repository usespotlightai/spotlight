import type { Meta, StoryContext, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor } from 'storybook/test';

import type { CreateWorkspaceRequestDto } from '@/lib/api';
import { api, json } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Workspace/Create workspace',
  ...pageStory<Record<never, never>>({
    states: ['data'],
    at: '/workspaces/new',
    args: { account: 'no-workspace' },
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

type User = StoryContext['userEvent'];

const nameWorkspace = async (user: User, name: string) => {
  await user.type(await screen.findByPlaceholderText('Workspace name'), name);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
};

const nameTeam = async (user: User) => {
  await user.type(await screen.findByPlaceholderText('Product'), 'Platform');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
};

const create = async (user: User, name: string) => {
  await nameWorkspace(user, name);
  await nameTeam(user);
  await user.click(await screen.findByRole('button', { name: /^Role:/ }));
  await user.click(
    await screen.findByRole('menuitemradio', { name: 'Founder' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Create workspace' }),
  );
};

export const CreateWorkspace: Story = {
  name: 'Create workspace',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Create workspace' }),
    ).toBeVisible();
    await expect(canvas.getByText('sam@example.com')).toBeVisible();
  },
};

export const SignedOut: Story = {
  args: { account: 'signed-out' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Log in' }),
    ).toBeVisible();
  },
};

export const NamingTheFirstTeam: Story = {
  play: async ({ canvas, userEvent }) => {
    await nameWorkspace(userEvent, 'Northwind');
    await expect(
      await canvas.findByRole('heading', { name: 'Name your first team' }),
    ).toBeVisible();
  },
};

export const TellingUsAboutYou: Story = {
  play: async ({ canvas, userEvent }) => {
    await nameWorkspace(userEvent, 'Northwind');
    await nameTeam(userEvent);
    await expect(
      await canvas.findByRole('heading', { name: 'Tell us about you' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Role: Select your role' }),
    ).toBeVisible();
  },
};

let created: CreateWorkspaceRequestDto | null = null;

export const Creating: Story = {
  beforeEach: () => {
    created = null;
    useHandlers(
      api.post<CreateWorkspaceRequestDto>(
        '/workspaces',
        async ({ request }) => {
          const body = await request.json();
          created = body;

          return json(
            {
              id: `workspace_${body.slug}`,
              name: body.name,
              slug: body.slug,
              teams: [{ id: `team_${body.slug}`, name: body.teamName }],
            },
            201,
          );
        },
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await create(userEvent, 'Northwind');
    await waitFor(() =>
      expect(created).toMatchObject({
        name: 'Northwind',
        slug: 'northwind',
        teamName: 'Platform',
      }),
    );
    await waitFor(() =>
      expect(
        canvas.queryByRole('heading', { name: 'Tell us about you' }),
      ).toBeNull(),
    );
  },
};

export const AddressTaken: Story = {
  play: async ({ userEvent }) => {
    await create(userEvent, 'Acme');
    await expect(
      await screen.findByText(
        'This workspace URL is already taken. Please go back and choose another.',
      ),
    ).toBeVisible();
  },
};

export const CreateFails: Story = {
  args: { actions: 'fail' },
  play: async ({ userEvent }) => {
    await create(userEvent, 'Northwind');
    await expect(
      await screen.findByText(
        'Sorry, that could not be saved. Please try again.',
      ),
    ).toBeVisible();
  },
};
