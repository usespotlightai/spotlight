import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';

import { ProposedMemoryCard } from '@/components/features/inbox/memories/ProposedMemoryCard';
import type { ProposedMemory } from '@/lib/memory';

const PULL_REQUEST: NonNullable<ProposedMemory['pullRequest']> = {
  url: 'https://github.com/acme/handbook/pull/88',
  state: 'open',
  held: false,
};

const ADA = { id: 'user_ada', name: 'Ada Lovelace', image: null };

const PROPOSED: ProposedMemory = {
  id: 'memory_staging_restart',
  body: 'The staging queue worker must be restarted after every deploy, or it keeps the old retry limits.',
  state: 'opened',
  scope: 'line',
  repository: 'acme/worker',
  paths: [],
  forgets: null,
  draft: {
    key: 'delivery/staging-restart',
    folder: { repository: 'acme/handbook', path: 'memory/core/delivery' },
    file: 'staging-restart.md',
    text: '---\nrepository: acme/worker\n---\nThe staging queue worker must be restarted after every deploy, or it keeps the old retry limits.\n',
    hcl: 'resource "spotlight_memories" "delivery" {\n  team = "core"\n  line = "delivery"\n}\n',
    writable: true,
  },
  pullRequest: PULL_REQUEST,
  acceptedBy: ADA,
  closedBy: null,
  settledAt: null,
  harness: null,
  steps: [],
  notes: [],
};

const meta = {
  title: 'Inbox/Proposed memories/Card',
  decorators: [
    (Story) => (
      <MemoryRouter>
        <div className="max-w-2xl p-4">
          <Story />
        </div>
      </MemoryRouter>
    ),
  ],
  args: { memory: PROPOSED },
  render: ({ memory }) => (
    <ProposedMemoryCard
      memory={memory}
      failure={null}
      position={1}
      run={{
        path: '/w/acme/team/team_platform/runs/run_1',
        title: 'Add retries to the billing webhook',
      }}
      pending={false}
      onAccept={() => undefined}
      onReject={() => undefined}
    />
  ),
} satisfies Meta<{ memory: ProposedMemory }>;

export default meta;

const UNDECIDED: ProposedMemory = {
  ...PROPOSED,
  state: 'proposed',
  pullRequest: null,
  acceptedBy: null,
};

const FORGETS = {
  key: 'delivery/staging-restart',
  reason:
    'The worker reloads its retry limits on deploy since the config watcher landed. No restart is needed.',
};

export const Proposed: StoryObj<typeof meta> = {
  args: { memory: UNDECIDED },
};

export const ProposedForget: StoryObj<typeof meta> = {
  args: {
    memory: {
      ...UNDECIDED,
      forgets: FORGETS,
      draft: { ...PROPOSED.draft, text: '' },
    },
  },
};

export const Accepted: StoryObj<typeof meta> = {
  args: { memory: { ...PROPOSED, state: 'accepted', pullRequest: null } },
};

export const InAPullRequest: StoryObj<typeof meta> = {};

export const CannotWriteTheFile: StoryObj<typeof meta> = {
  args: {
    memory: {
      ...PROPOSED,
      state: 'accepted',
      pullRequest: null,
      draft: { ...PROPOSED.draft, writable: false },
    },
  },
};

export const Forgetting: StoryObj<typeof meta> = {
  args: {
    memory: {
      ...PROPOSED,
      forgets: FORGETS,
      draft: { ...PROPOSED.draft, text: '' },
    },
  },
};

export const Merged: StoryObj<typeof meta> = {
  args: {
    memory: {
      ...PROPOSED,
      state: 'merged',
      pullRequest: { ...PULL_REQUEST, state: 'merged' },
    },
  },
};

export const Dismissed: StoryObj<typeof meta> = {
  args: {
    memory: {
      ...PROPOSED,
      state: 'closed',
      pullRequest: { ...PULL_REQUEST, state: 'closed' },
    },
  },
};
