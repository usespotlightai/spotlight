import type { Meta, StoryObj } from '@storybook/react-vite';

import { storeBoardView } from '@/lib/board';
import { blockedBy } from '@/mocks/world/blocking';
import { onHoldBy } from '@/mocks/world/holds';
import { MAYA } from '@/mocks/world/people';
import { withPullRequests } from '@/mocks/world/task-pull-requests';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type LineBoardArgs = {
  readonly line: 'line_delivery' | 'line_incidents';
  readonly hold: 'none' | 'taken';
  readonly blocking: 'none' | 'linked';
  readonly pullRequests: 'one' | 'stacked';
};

const meta = {
  title: 'Team/Lines/Board',
  ...pageStory<LineBoardArgs>({
    at: ({ line }) => `/w/acme/team/team_platform/lines/${line}`,
    args: {
      line: 'line_delivery',
      hold: 'none',
      blocking: 'none',
      pullRequests: 'one',
    },
    argTypes: {
      line: choice('Line', {
        line_delivery: 'Delivery',
        line_incidents: 'Incidents',
      }),
      hold: choice('Hold', {
        none: 'Nothing on hold',
        taken: 'A task on hold',
      }),
      blocking: choice('Blocking', {
        none: 'Nothing blocks anything',
        linked: 'Tasks wait for other tasks',
      }),
      pullRequests: choice('Pull requests', {
        one: 'One per task',
        stacked: 'A task with a stack',
      }),
    },
    world: ({ hold, blocking, pullRequests }) => {
      if (pullRequests === 'stacked') {
        withPullRequests('team_platform', 'task_retries', [
          'https://github.com/acme/api/pull/433',
          'https://github.com/acme/api/pull/434',
          'https://github.com/acme/web/pull/91',
          'https://github.com/acme/api/pull/435',
        ]);
      }
      if (blocking === 'linked') {
        storeBoardView('line_delivery', 'backlog');
        blockedBy('team_platform', 'task_billing', ['task_retries']);
        blockedBy('team_platform', 'task_tokens', [
          'task_rate_limits',
          'task_retry_after',
        ]);
      }
      if (hold === 'taken') {
        onHoldBy('team_platform', 'task_retries', MAYA);
      }
    },
  }),
} satisfies Meta<PageArgs & LineBoardArgs>;

export default meta;

export const Board: StoryObj<typeof meta> = {};

export const Held: StoryObj<typeof meta> = {
  args: { hold: 'taken' },
};

export const Blocked: StoryObj<typeof meta> = {
  args: { blocking: 'linked' },
};

export const StackedPullRequests: StoryObj<typeof meta> = {
  args: { pullRequests: 'stacked' },
};
