import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { DashboardLayout } from '@/components/shell/layout/DashboardLayout';
import { AppTabStrip } from '@/components/shell/tabs/AppTabStrip';

const TABS = [
  {
    id: 'a',
    path: '/w/acme/inbox',
    title: 'Inbox',
    back: [{ path: '/w/acme/team/team_1/runs' }],
    forward: [],
  },
  {
    id: 'b',
    path: '/w/acme/team/team_1/runs',
    title: 'Runs',
    back: [],
    forward: [],
  },
];

const meta = {
  title: 'Shell/AppTabStrip',
  component: AppTabStrip,
  args: {
    tabs: TABS,
    activeId: 'a',
    splitId: null,
    canGoBack: true,
    canGoForward: false,
    onSelect: () => {},
    onClose: () => {},
    onOpen: () => {},
    onBack: () => {},
    onForward: () => {},
  },
  beforeEach: () => {
    Object.assign(window, { spotlightDesktop: { platform: 'darwin' } });

    return () => {
      Reflect.deleteProperty(window, 'spotlightDesktop');
    };
  },
} satisfies Meta<typeof AppTabStrip>;

export default meta;

type Story = StoryObj<typeof meta>;

export const InDesktopApp: Story = {
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('button', { name: 'Inbox', current: 'page' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Runs', current: false }),
    ).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Back' })).toBeEnabled();
    await expect(
      canvas.getByRole('button', { name: 'Forward' }),
    ).toBeDisabled();
  },
};

export const SplitView: Story = {
  args: { splitId: 'b' },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('button', { name: 'Inbox', current: 'page' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Runs', current: 'page' }),
    ).toBeVisible();
  },
};

export const NothingToGoBackTo: Story = {
  args: { canGoBack: false, canGoForward: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Back' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Forward' })).toBeEnabled();
  },
};

export const BesideTheSidebar: Story = {
  render: (args) => (
    <DashboardLayout
      sidebar={<div className="pt-9 text-sm">Sidebar</div>}
      tabs={<AppTabStrip {...args} />}
    >
      <div className="p-4 text-sm">Inbox</div>
    </DashboardLayout>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Sidebar')).toBeVisible();
    await expect(
      canvas.getByRole('navigation', { name: 'Tabs' }),
    ).toBeVisible();
  },
};

export const InDark: Story = {
  beforeEach: () => {
    document.documentElement.classList.add('dark');

    return () => document.documentElement.classList.remove('dark');
  },
  play: async ({ canvas }) => {
    await expect(document.documentElement).toHaveClass('dark');
    await expect(
      canvas.getByRole('button', { name: 'Inbox', current: 'page' }),
    ).toBeVisible();
  },
};
