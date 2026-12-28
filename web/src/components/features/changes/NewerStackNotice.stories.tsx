import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';

import { NewerStackNotice } from '@/components/features/changes/NewerStackNotice';
import { ReviewContext } from '@/lib/review-context';
import {
  CHECKOUT_NOT_GENERATED,
  CHECKOUT_REPLACED,
  CHECKOUT_WAITING,
} from '@/test/fixtures/change-stack-cases';

const meta = {
  title: 'Team/Runs/Change stack/Newer change',
  component: NewerStackNotice,
  args: { newer: CHECKOUT_REPLACED, onShow: fn() },
} satisfies Meta<typeof NewerStackNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Ready: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Show it' }));
    await expect(args.onShow).toHaveBeenCalledOnce();
  },
};

export const Generating: Story = {
  args: { newer: { state: 'generating', waiting: null, failure: null } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(
      'A newer change is here. Its change stack is being generated.',
    );
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};

export const NotGenerated: Story = {
  args: { newer: CHECKOUT_NOT_GENERATED },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(
      'A newer change is here. Its change stack couldn’t be generated. Spotlight didn’t get a usable draft.',
    );
  },
};

export const TooLarge: Story = {
  args: {
    newer: {
      state: 'failed',
      waiting: null,
      failure: 'The change is too large for one change stack.',
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(
      'A newer change is here. Its change stack couldn’t be generated. The change is too large for one change stack.',
    );
    await expect(
      canvas.getByRole('button', { name: 'Show it' }),
    ).toBeInTheDocument();
  },
};

export const OnHold: Story = {
  args: { newer: CHECKOUT_WAITING },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(
      'A newer change is here. Claude Code reached its usage limit. It continues at 14:00.',
    );
  },
};

export const WhileCommentingOnALine: Story = {
  decorators: [
    (Story) => (
      <ReviewContext
        value={{
          teamId: 'team_1',
          taskId: 'task_1',
          repository: 'api',
          changeStack: 'stack_checkout',
          review: undefined,
          threads: [],
          composing: {
            path: 'src/checkout/refund.ts',
            side: 'new',
            line: 9,
            startLine: null,
          },
          composerAppears: true,
          compose: () => {},
        }}
      >
        <Story />
      </ReviewContext>
    ),
  ],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(
      'A newer change is here. Add or cancel your comment to see it.',
    );
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};
