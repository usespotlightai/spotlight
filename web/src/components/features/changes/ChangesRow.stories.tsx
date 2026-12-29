import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { expect } from 'storybook/test';

import { ChangesRow } from '@/components/features/changes/ChangesRow';
import { stackWait } from '@/test/fixtures/change-stack-cases';

const meta = {
  component: ChangesRow,
  args: { to: '/', generating: true, added: 61, removed: 4, waitsFor: null },
  decorators: [
    (Story) => (
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <div className="w-64 p-4">
            <Story />
          </div>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  ],
} satisfies Meta<typeof ChangesRow>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Ready: Story = {
  args: { generating: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('link')).toHaveTextContent(/^Changes\+61−4$/);
  },
};

export const Generating: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('link', { name: /Changes/ })).toBeVisible();
    await expect(canvas.queryByText(/Waiting|again/)).toBeNull();
  },
};

export const Waiting: Story = {
  args: { waitsFor: stackWait('shared-draft') },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        'Waiting for another change stack of the same change, so Spotlight can reuse its layers.',
      ),
    ).toBeVisible();
  },
};
