import type { Meta, StoryObj } from '@storybook/react-vite';

import { SidebarAccount } from '@/components/shell/layout/SidebarAccount';

const meta = {
  title: 'Shell/SidebarAccount',
  component: SidebarAccount,
  args: {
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
      <div className="w-64 border-r bg-background px-3 py-2">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SidebarAccount>;

export default meta;

type Story = StoryObj<typeof meta>;

export const UpToDate: Story = {};

export const NewerBuild: Story = { args: { newer: true } };
