import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  CHECKS_PATTERN_ID,
  FIXING_PATTERN_ID,
  HAND_OFF_PATTERN_ID,
  MEMORY_PATTERN_ID,
  PATTERN_ID,
  REDISCOVERY_PATTERN_ID,
  RETRY_LOOP_PATTERN_ID,
  TOOL_CALL_PATTERN_ID,
  UNEXERCISED_REMOVAL_PATTERN_ID,
  USAGE_PATTERN_ID,
  WASTED_ORDER_PATTERN_ID,
  WATCHED_REMOVAL_PATTERN_ID,
  patternViewer,
} from '@/mocks/world/patterns';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Patterns',
  ...pageStory<{ pattern: string }>({
    at: ({ pattern }) =>
      insightsPath(SLUG, PLATFORM_ID, {
        tab: 'patterns',
        period: '30d',
        filter: { pattern },
        page: 1,
      }),
    args: { pattern: '' },
  }),
} satisfies Meta<PageArgs & { pattern: string }>;

export default meta;

type Story = StoryObj<typeof meta>;

const opens = (
  name: string,
  pattern: string,
  title: string,
  ...also: readonly (string | RegExp)[]
): Story => ({
  name,
  args: { pattern },
  play: async ({ canvas }) => {
    const panel = within(
      await canvas.findByRole('region', { name: 'Pattern' }),
    );
    await expect(await panel.findByText(title)).toBeVisible();
    for (const each of also) {
      await expect(panel.getByText(each)).toBeVisible();
    }
  },
});

export const Patterns: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Agents read optional settings without a null check',
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: /^Grouping spend/ }),
    ).toBeVisible();
  },
};

export const CorrectionPattern: Story = opens(
  'Pattern from corrections',
  PATTERN_ID,
  'Agents read optional settings without a null check',
);

export const NotOnTheTeam: Story = {
  name: 'Not on the team',
  args: { pattern: PATTERN_ID },
  beforeEach: () => {
    patternViewer().mayChange = false;
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', {
        name: 'Dismiss',
        description:
          'Only members of the team and workspace admins can dismiss its patterns.',
      }),
    ).toBeDisabled();
  },
};

export const UsagePattern: Story = opens(
  'Pattern from usage',
  USAGE_PATTERN_ID,
  'Implementation runs cost 2.6 times their baseline',
);

export const FixedPattern: Story = opens(
  'Fixed pattern',
  FIXING_PATTERN_ID,
  'Agents read Retry-After as milliseconds',
  'Fixed, watching for new corrections',
);

export const HandOffBounce: Story = opens(
  'Hand-off bounce',
  HAND_OFF_PATTERN_ID,
  'Code Review sends work from Implementation back',
);

export const ChecksFailAfterHandOver: Story = opens(
  'Checks fail after hand-over',
  CHECKS_PATTERN_ID,
  'Implementation hands over work that fails npm test',
);

export const FailingToolCall: Story = opens(
  'Failing tool call',
  TOOL_CALL_PATTERN_ID,
  'Implementation runs fail npm run db:migrate on 3 tasks',
);

export const RetryLoop: Story = opens(
  'Retry loop',
  RETRY_LOOP_PATTERN_ID,
  'Implementation runs repeat gh run view up to 7 times in a row',
);

export const Rediscovery: Story = opens(
  'Rediscovery',
  REDISCOVERY_PATTERN_ID,
  'Implementation runs read the same things before they change anything',
);

export const WastedOrder: Story = opens(
  'Wasted order',
  WASTED_ORDER_PATTERN_ID,
  'Implementation runs look up what a later call gives them',
);

export const AboutAMemory: Story = opens(
  'About a memory',
  MEMORY_PATTERN_ID,
  'Implementation runs do worse with the memory M-41',
);

export const HarmWatched: Story = opens(
  'Change watched for harm',
  WATCHED_REMOVAL_PATTERN_ID,
  'Implementation had the skill deploy-runbook on 30 runs in a row, and none of them read it',
  'Resolved',
);

export const HarmWatchNotExercised: Story = opens(
  'Harm watch ended, not exercised',
  UNEXERCISED_REMOVAL_PATTERN_ID,
  'Code Review had the skill small-pull-requests on 30 runs in a row, and none of them read it',
  /^Not exercised:/,
);

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(
        canvas.getAllByText(
          'No repeated correction and no usage pattern in the runs.',
        ),
      ).toHaveLength(2),
    );
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', {
        name: /^Loading the patterns on Delivery/,
      }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The patterns on Delivery could not be loaded.'),
    ).toBeVisible();
  },
};
