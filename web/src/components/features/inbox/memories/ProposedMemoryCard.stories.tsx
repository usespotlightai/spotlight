import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';
import { expect } from 'storybook/test';

import { ProposedMemoryCard } from '@/components/features/inbox/memories/ProposedMemoryCard';
import { decisionBlockOf, type ProposedMemory } from '@/lib/memory';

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
  ending: null,
  harness: null,
  steps: [],
  notes: [],
  restsOn: 'run',
  replaces: null,
  alike: [],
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
  args: { memory: PROPOSED, mayDecide: true },
  render: ({ memory, mayDecide }) => (
    <ProposedMemoryCard
      memory={memory}
      failure={null}
      position={1}
      source={{
        path: '/w/acme/team/team_platform/runs/run_1',
        title: 'Add retries to the billing webhook',
      }}
      pending={false}
      blocked={decisionBlockOf(mayDecide)}
      onAccept={() => undefined}
      onReject={() => undefined}
    />
  ),
} satisfies Meta<{ memory: ProposedMemory; mayDecide: boolean }>;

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

type Story = StoryObj<typeof meta>;

const headed =
  (heading: string, pullRequest?: string): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: heading }),
    ).toBeVisible();
    if (pullRequest !== undefined) {
      await expect(
        canvas.getByRole('link', {
          name: `Pull request 88 in acme/handbook, ${pullRequest}`,
        }),
      ).toBeVisible();
    }
  };

export const Proposed: Story = {
  args: { memory: UNDECIDED },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Remember this?' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Remember memory 1' }),
    ).toBeEnabled();
  },
};

export const NotOnTheTeam: Story = {
  name: 'Not on the team',
  args: { memory: UNDECIDED, mayDecide: false },
  play: async ({ canvas }) => {
    for (const name of ['Remember memory 1', 'Dismiss memory 1']) {
      await expect(
        await canvas.findByRole('button', {
          name,
          description: /can decide on its memories\.$/,
        }),
      ).toBeDisabled();
    }
  },
};

export const ProposedForget: Story = {
  args: {
    memory: {
      ...UNDECIDED,
      forgets: FORGETS,
      draft: { ...PROPOSED.draft, text: '' },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Forget delivery/staging-restart?',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Forget memory 1' }),
    ).toBeEnabled();
  },
};

const FROM_AN_ANSWER: ProposedMemory = {
  ...UNDECIDED,
  restsOn: 'answer',
  notes: [
    {
      position: 4,
      by: 'person',
      author: ADA,
      text: 'Restart it. The staging worker keeps the old retry limits until someone restarts it after a deploy.',
    },
  ],
};

export const FromAnAnswer: Story = {
  args: { memory: FROM_AN_ANSWER },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Ada Lovelace wrote:')).toBeVisible();
    await expect(canvas.getByText(/^Restart it\./)).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Add retries to the billing webhook' }),
    ).toBeVisible();
  },
};

export const FromAnAnswerWithNobodyNamed: Story = {
  args: {
    memory: {
      ...FROM_AN_ANSWER,
      notes: FROM_AN_ANSWER.notes.map((each) => ({ ...each, author: null })),
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('A teammate wrote:')).toBeVisible();
  },
};

export const BesideAlikeMemories: Story = {
  args: {
    memory: {
      ...FROM_AN_ANSWER,
      alike: [
        {
          key: 'delivery/restart-staging-worker',
          body: 'Restart the staging queue worker when a job hangs.',
        },
        {
          key: 'staging-deploys',
          body: 'Staging deploys every merge to the main branch.',
        },
      ],
    },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Your team already remembers:'),
    ).toBeVisible();
    await expect(
      canvas.getByText('Restart the staging queue worker when a job hangs.'),
    ).toBeVisible();
    await expect(canvas.getAllByRole('listitem')).toHaveLength(2);
  },
};

export const ForgetFromAnAnswer: Story = {
  args: {
    memory: {
      ...FROM_AN_ANSWER,
      forgets: FORGETS,
      draft: { ...PROPOSED.draft, text: '' },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Based on an answer in/),
    ).toBeVisible();
  },
};

export const Accepted: Story = {
  args: { memory: { ...PROPOSED, state: 'accepted', pullRequest: null } },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/Adding this change to the memory pull request/),
    ).toBeVisible();
  },
};

export const InAPullRequest: Story = {
  play: headed('Remembering', 'open'),
};

export const CannotWriteTheFile: Story = {
  args: {
    memory: {
      ...PROPOSED,
      state: 'accepted',
      pullRequest: null,
      draft: { ...PROPOSED.draft, writable: false },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/can’t write to the memory folder/),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Copy memory 1 as HCL' }),
    ).toBeVisible();
  },
};

export const Forgetting: Story = {
  args: {
    memory: {
      ...PROPOSED,
      forgets: FORGETS,
      draft: { ...PROPOSED.draft, text: '' },
    },
  },
  play: headed('Forgetting delivery/staging-restart'),
};

export const Merged: Story = {
  args: {
    memory: {
      ...PROPOSED,
      state: 'merged',
      pullRequest: { ...PULL_REQUEST, state: 'merged' },
    },
  },
  play: headed('Remembered', 'merged'),
};

const KEPT: ProposedMemory = {
  ...PROPOSED,
  state: 'closed',
  forgets: FORGETS,
  draft: { ...PROPOSED.draft, text: '' },
  pullRequest: null,
  ending: 'changed_by_team',
};

const keptSaying =
  (sentence: string): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: /^Kept delivery\/staging-restart/,
      }),
    ).toBeVisible();
    await expect(canvas.getByText(sentence)).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Show memory 1' }),
    ).toBeVisible();
  };

export const KeptSinceTheTeamChangedIt: Story = {
  args: { memory: KEPT },
  play: keptSaying(
    'Ada Lovelace chose to forget it, but the team changed it first. Spotlight left it as it is.',
  ),
};

export const KeptWithNobodyNamed: Story = {
  args: { memory: { ...KEPT, acceptedBy: { ...ADA, name: null } } },
  play: keptSaying(
    'Chosen to forget, but the team changed it first. Spotlight left it as it is.',
  ),
};

export const ForgottenSinceTheTeamRemovedIt: Story = {
  args: { memory: { ...KEPT, ending: 'removed_by_team' } },
  play: headed('Forgot delivery/staging-restart'),
};

export const Dismissed: Story = {
  args: {
    memory: {
      ...PROPOSED,
      state: 'closed',
      pullRequest: { ...PULL_REQUEST, state: 'closed' },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Show memory 1' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', {
        name: 'Pull request 88 in acme/handbook, closed',
      }),
    ).toBeVisible();
  },
};
