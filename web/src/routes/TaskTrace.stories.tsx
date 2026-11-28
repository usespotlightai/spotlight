import type { Meta, StoryObj } from '@storybook/react-vite';

import { withJudgeHidden, withoutPeople } from '@/mocks/world/inbox-scores';
import { inboxStore } from '@/mocks/world/inbox-store';
import { makeUsageUnknown } from '@/mocks/world/work';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type Verdicts = 'seeded' | 'judge-only' | 'judge-hidden';

const VERDICTS = {
  'judge-only': withoutPeople,
  'judge-hidden': withJudgeHidden,
} as const;

type Usage = 'reported' | 'unknown';

type TaskTraceArgs = {
  readonly task:
    | 'task_retries'
    | 'task_billing'
    | 'task_search'
    | 'task_retry_after';
  readonly verdicts: Verdicts;
  readonly usage: Usage;
};

const meta = {
  title: 'Team/Lines/Task trace',
  ...pageStory<TaskTraceArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ task }) => `/w/acme/team/team_platform/tasks/${task}/trace`,
    args: { task: 'task_retries', verdicts: 'seeded', usage: 'reported' },
    argTypes: {
      task: choice('Task', {
        task_retries: 'Working',
        task_billing: 'Run failed',
        task_search: 'Judge disagrees with people',
        task_retry_after: 'Tool models spent',
      }),
      verdicts: choice<Verdicts>('Verdicts', {
        seeded: 'As seeded',
        'judge-only': 'Judge only, no word from people',
        'judge-hidden': 'Judge verdicts hidden',
      }),
      usage: choice<Usage>('Usage', {
        reported: 'As reported',
        unknown: 'Unknown',
      }),
    },
    world: ({ verdicts, usage }) => {
      if (usage === 'unknown') {
        makeUsageUnknown();
      }
      if (verdicts === 'seeded') return;

      const { scores } = inboxStore();
      for (const [runId, each] of Object.entries(scores)) {
        scores[runId] = VERDICTS[verdicts](each);
      }
    },
  }),
} satisfies Meta<PageArgs & TaskTraceArgs>;

export default meta;

export const TaskTrace: StoryObj<typeof meta> = { name: 'Task trace' };
