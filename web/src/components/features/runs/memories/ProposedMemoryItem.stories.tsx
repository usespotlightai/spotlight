import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';
import { expect } from 'storybook/test';

import { ProposedMemoryItem } from '@/components/features/runs/memories/ProposedMemoryItem';
import type { ProposedMemory } from '@/lib/memory';

const KEPT: ProposedMemory = {
  id: 'memory_staging_restart',
  body: 'The staging queue worker must be restarted after every deploy, or it keeps the old retry limits.',
  state: 'closed',
  scope: 'line',
  repository: 'acme/worker',
  paths: [],
  forgets: {
    key: 'delivery/staging-restart',
    reason: 'The worker reloads its retry limits on deploy.',
  },
  draft: {
    key: 'delivery/staging-restart',
    folder: { repository: 'acme/handbook', path: 'memory/core/delivery' },
    file: 'staging-restart.md',
    text: '',
    hcl: '',
    writable: true,
  },
  pullRequest: null,
  acceptedBy: { id: 'user_ada', name: 'Ada Lovelace', image: null },
  closedBy: null,
  settledAt: '2026-12-10T09:00:00.000Z',
  ending: 'changed_by_team',
  harness: null,
  steps: [],
  notes: [],
  restsOn: 'run',
  replaces: null,
  alike: [],
};

const meta = {
  title: 'Runs/Memories/Proposed memory',
  component: ProposedMemoryItem,
  decorators: [
    (Story) => (
      <MemoryRouter>
        <ul className="max-w-2xl p-4">
          <Story />
        </ul>
      </MemoryRouter>
    ),
  ],
  args: { slug: 'acme', proposal: KEPT, reviewItemId: null },
} satisfies Meta<typeof ProposedMemoryItem>;

export default meta;

type Story = StoryObj<typeof meta>;

export const KeptSinceTheTeamChangedIt: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Kept delivery/staging-restart'),
    ).toBeVisible();
    await expect(
      canvas.getByText(
        'Ada Lovelace chose to forget it, but the team changed it first. Spotlight left it as it is.',
      ),
    ).toBeVisible();
    await expect(canvas.queryByText('Dismissed')).toBeNull();
  },
};
