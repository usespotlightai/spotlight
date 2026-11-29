import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';

import { RunProposedTasks } from '@/components/features/inbox/proposals/RunProposedTasks';
import { taskProposalKeys } from '@/hooks/api/useTaskProposals';
import type { TaskProposal } from '@/lib/task-proposal';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  PROPOSING_RUN_ID,
  PROPOSING_TASK_ID,
  taskProposals,
} from '@/mocks/world/task-proposals';

type ProposedTasksArgs = { readonly proposals: TaskProposal[] | null };

const seeded = (): TaskProposal[] =>
  structuredClone(taskProposals()[PROPOSING_TASK_ID] ?? []);

const firstCreated = (): TaskProposal[] =>
  seeded().map((entry) =>
    entry.number === 1
      ? {
          ...entry,
          proposal: {
            ...entry.proposal,
            state: 'created',
            taskId: 'task_sdk_backoff',
          },
        }
      : entry,
  );

function Seeded({ proposals }: ProposedTasksArgs) {
  const [client] = useState(() => {
    const made = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    if (proposals) {
      made.setQueryData(taskProposalKeys.forTask(PROPOSING_TASK_ID), proposals);
    }
    return made;
  });

  return (
    <QueryClientProvider client={client}>
      <RunProposedTasks
        slug={SLUG}
        teamId={PLATFORM_ID}
        taskId={PROPOSING_TASK_ID}
        runId={PROPOSING_RUN_ID}
      />
    </QueryClientProvider>
  );
}

const meta = {
  title: 'Inbox/Proposed tasks',
  decorators: [
    (Story) => (
      <MemoryRouter>
        <div className="max-w-2xl bg-surface p-4">
          <Story />
        </div>
      </MemoryRouter>
    ),
  ],
  args: { proposals: seeded() },
  render: ({ proposals }) => (
    <Seeded key={JSON.stringify(proposals)} proposals={proposals} />
  ),
} satisfies Meta<ProposedTasksArgs>;

export default meta;

export const WaitingForADecision: StoryObj<typeof meta> = {};

export const OneCreated: StoryObj<typeof meta> = {
  args: { proposals: firstCreated() },
};

export const Loading: StoryObj<typeof meta> = {
  args: { proposals: null },
};
