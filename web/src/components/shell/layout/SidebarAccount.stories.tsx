import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { expect, userEvent, within } from 'storybook/test';

import { SidebarAccount } from '@/components/shell/layout/SidebarAccount';

const meta = {
  title: 'Shell/SidebarAccount',
  component: SidebarAccount,
  args: {
    slug: 'acme',
    person: {
      id: 'u_1',
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      image: null,
    },
    workspaceName: 'Acme',
    newer: false,
  },
  decorators: [
    (Story) => (
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <div className="flex h-72 w-64 flex-col justify-end border-r bg-background px-3 py-2">
            <Story />
          </div>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  ],
} satisfies Meta<typeof SidebarAccount>;

export default meta;

type Story = StoryObj<typeof meta>;

export const UpToDate: Story = {};

export const NewerBuild: Story = { args: { newer: true } };

export const MenuOpen: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Ada Lovelace' }),
    );

    await expect(
      await within(document.body).findByRole('menu'),
    ).toBeInTheDocument();
  },
};
