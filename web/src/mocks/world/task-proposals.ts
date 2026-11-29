import type { TaskProposalResponseDto } from '@/lib/api';
import { perWorld } from '@/mocks/world';
import {
  minutesAfter,
  runsOfTask,
  seededTask,
} from '@/mocks/world/inbox-places';
import { PLATFORM_ID } from '@/mocks/world/platform';
import { proposalAt } from '@/mocks/world/team-chats';

export const PROPOSING_TASK_ID = 'task_retry_after';
export const PROPOSING_RUN_ID = 'run_retry_after_1';

const startedAt = (): string =>
  runsOfTask(PROPOSING_TASK_ID).find((run) => run.id === PROPOSING_RUN_ID)
    ?.startedAt ?? new Date().toISOString();

const seedTaskProposals = (): Record<string, TaskProposalResponseDto[]> => {
  const proposing = seededTask(PROPOSING_TASK_ID);
  const proposed = (
    number: number,
    proposal: TaskProposalResponseDto['proposal'],
  ): TaskProposalResponseDto => ({
    number,
    runId: PROPOSING_RUN_ID,
    proposedAt: minutesAfter(startedAt(), number),
    attachments: [],
    proposal,
  });

  return {
    [PROPOSING_TASK_ID]: [
      proposed(
        1,
        proposalAt(PLATFORM_ID, 'station_implementation', {
          title: 'Back off in the partner SDK on a 503',
          description:
            'The SDK retries at once. Make it wait for the time in `Retry-After` before the next try.',
          blockedByTasks: [{ taskId: proposing.id, title: proposing.title }],
        }),
      ),
      proposed(
        2,
        proposalAt(PLATFORM_ID, 'station_backlog', {
          title: 'Document Retry-After for partners',
          description:
            'Add a section to the partner docs on 503 responses and how long to wait.',
          blockedBy: [1],
        }),
      ),
      proposed(
        3,
        proposalAt(PLATFORM_ID, 'station_implementation', {
          title: 'Show shed load on the status page',
          description: null,
          state: 'dismissed',
        }),
      ),
    ],
  };
};

export const taskProposals = perWorld(
  (kind): Record<string, TaskProposalResponseDto[]> =>
    kind === 'empty' ? {} : seedTaskProposals(),
);

export const openProposalsOfRun = (taskId: string, runId: string): number =>
  (taskProposals()[taskId] ?? []).filter(
    (each) => each.runId === runId && each.proposal.state === 'open',
  ).length;
