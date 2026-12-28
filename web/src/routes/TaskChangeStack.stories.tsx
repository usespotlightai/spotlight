import type { Meta, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { expect, screen, waitFor, within } from 'storybook/test';

import type { ChangeStackResponseDto } from '@/lib/api';
import { api, json, problem } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { choice, type PageArgs, pageStory } from '@/stories/application';
import {
  CHECKOUT,
  CHECKOUT_FAILED,
  CHECKOUT_FOR_ANOTHER_DRAFT,
  CHECKOUT_FOR_A_POOL,
  CHECKOUT_FOR_ITS_NEXT_TRY,
  CHECKOUT_GENERATING,
  CHECKOUT_NOT_GENERATED,
  CHECKOUT_REDRAFTING,
  CHECKOUT_REPLACED,
  CHECKOUT_WAITING,
  CHECKOUT_WAITING_IN_VAIN,
  LONG_NAMES,
  LONG_PATH,
  UNUSUAL_FILES,
  largestStack,
} from '@/test/fixtures/change-stack-cases';

type TaskChangeStackArgs = {
  readonly opened: 'run' | 'push' | 'fourthLayer' | 'goneLayer';
};

const OPENED_QUERY: Record<TaskChangeStackArgs['opened'], string> = {
  run: '?repository=api',
  push: '?repository=worker',
  fourthLayer: '?repository=api&layer=c1.l4',
  goneLayer: '?repository=api&layer=c9.l9',
};

const meta = {
  title: 'Team/Lines/Task change stack',
  ...pageStory<TaskChangeStackArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ opened }) =>
      `/w/acme/team/team_platform/tasks/task_postgres/changes${OPENED_QUERY[opened]}`,
    args: { opened: 'push' },
    argTypes: {
      opened: choice('Opened', {
        run: 'From a run',
        push: 'From a push',
        fourthLayer: 'At the fourth layer',
        goneLayer: 'At a layer that is gone',
      }),
    },
  }),
} satisfies Meta<PageArgs & TaskChangeStackArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const TaskChangeStack: Story = {
  name: 'Task change stack',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Bump pg to 8.13.1' }),
    ).toBeVisible();
    await expect(canvas.getByText('Pushed by maya-chen')).toBeVisible();
  },
};

export const FromARun: Story = {
  args: { opened: 'run' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Drop pg-native and bump pg to 8.13.1',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Removed since the previous stack' }),
    ).toBeVisible();
  },
};

export const Approving: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /Finish/ }),
    );
    await userEvent.click(
      await screen.findByRole('radio', { name: /^Approve/ }),
    );

    await waitFor(() =>
      expect(
        screen.getByText(
          'Covers the change shown here. If the pull request is at another commit when Spotlight posts it, it becomes a comment.',
        ),
      ).toBeVisible(),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Submit review' }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Submit review' }),
      ).toBeNull(),
    );
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading change stack' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the change stack.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

const serving = (...stacks: ChangeStackResponseDto[]) =>
  useHandlers(
    api.get('/teams/:teamId/tasks/:taskId/change-stacks', () =>
      json({ stacks }),
    ),
  );

export const Generating: Story = {
  beforeEach: () => serving(CHECKOUT_GENERATING),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Generating the change stack'),
    ).toBeVisible();
    await expect(
      canvas.getByText('Organizing 6 hunks across 6 files for review.'),
    ).toBeVisible();
  },
};

export const WaitingForTheUsageLimit: Story = {
  beforeEach: () => serving(CHECKOUT_WAITING),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Change stack on hold')).toBeVisible();
    await expect(
      canvas.getByText(/^Paused until .+ due to a usage limit\.$/),
    ).toBeVisible();
  },
};

export const StopsWaitingForTheUsageLimit: Story = {
  beforeEach: () => serving(CHECKOUT_WAITING_IN_VAIN),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Change stack on hold')).toBeVisible();
    await expect(
      canvas.getByText(
        /^Paused due to a usage limit\. Spotlight stops waiting at .+\.$/,
      ),
    ).toBeVisible();
  },
};

const waitingFor = (
  stack: ChangeStackResponseDto,
  words: RegExp | string,
): Story => ({
  beforeEach: () => serving(stack),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Change stack waiting')).toBeVisible();
    await expect(canvas.getByText(words)).toBeVisible();
  },
});

export const WaitingForAnotherDraft = waitingFor(
  CHECKOUT_FOR_ANOTHER_DRAFT,
  'Waiting for another change stack of the same change, so Spotlight can reuse its layers.',
);

export const WaitingForItsNextTry = waitingFor(
  CHECKOUT_FOR_ITS_NEXT_TRY,
  /^Spotlight didn’t get a usable draft and will try again at .+\.$/,
);

export const WaitingForAPool = waitingFor(
  CHECKOUT_FOR_A_POOL,
  'All compatible pools are busy or waiting for the image. This drafting run will start when a pool is ready.',
);

export const Redrafting: Story = {
  beforeEach: () => serving(CHECKOUT_REDRAFTING),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Count the cart' }),
    ).toBeVisible();
  },
};

export const Failed: Story = {
  beforeEach: () => serving(CHECKOUT_FAILED),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The change is too large for one change stack.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Back to the task' }),
    ).toBeVisible();
  },
};

const againAnswers = (answer: () => Response) =>
  useHandlers(
    api.post('/teams/:teamId/change-stacks/:stackId/generate-again', answer),
  );

export const GenerateAgain: Story = {
  beforeEach: () => {
    serving(CHECKOUT_NOT_GENERATED);
    againAnswers(() => json(CHECKOUT_GENERATING));
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Generate again' }),
    );
    await expect(
      await canvas.findByText('Generating the change stack'),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Generate again' }),
    ).toBeNull();
  },
};

export const GenerateAgainRefused: Story = {
  beforeEach: () => {
    serving(CHECKOUT_NOT_GENERATED);
    againAnswers(() => {
      serving(CHECKOUT_GENERATING);
      return problem(409, 'Spotlight is already generating this change stack.');
    });
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Generate again' }),
    );
    await expect(
      await screen.findByText(
        'Spotlight is already generating this change stack.',
      ),
    ).toBeVisible();
    await expect(
      await canvas.findByText('Generating the change stack'),
    ).toBeVisible();
  },
};

export const NoStack: Story = {
  beforeEach: () => serving(),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No change stack yet')).toBeVisible();
  },
};

export const ALayerThatIsGone: Story = {
  args: { opened: 'goneLayer' },
  beforeEach: () => serving(CHECKOUT),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Count the cart' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: /^1\s*Count the cart/ }),
    ).toHaveAttribute('aria-current', 'step');
  },
};

export const LongNames: Story = {
  beforeEach: () => serving(LONG_NAMES),
  play: async ({ canvas }) => {
    const card = await canvas.findByRole('article', { name: LONG_PATH });
    await expect(card).toBeVisible();

    const name = within(card).getByText('the-end.ts');
    const text = document.createRange();
    text.selectNodeContents(name);
    await expect(name.getBoundingClientRect().width).toBeGreaterThanOrEqual(
      text.getBoundingClientRect().width,
    );
    await expect(document.documentElement.scrollWidth).toBe(
      document.documentElement.clientWidth,
    );
  },
};

export const FilesWithNoLines: Story = {
  beforeEach: () => serving(UNUSUAL_FILES),
  play: async ({ canvas }) => {
    const card = async (name: string) =>
      within(await canvas.findByRole('article', { name }));

    await expect(
      await (await card('src/empty.ts')).findByText('This file is empty.'),
    ).toBeVisible();
    await expect(
      await (
        await card('public/logo.png')
      ).findByText('Git shows no lines for this file.'),
    ).toBeVisible();
    await expect(
      await (await card('scripts/release.sh')).findByText('No lines changed.'),
    ).toBeVisible();
    await expect(
      (await card('src/moved.ts')).getByText('Renamed from src/old.ts'),
    ).toBeVisible();
  },
};

export const FilesWithUnusualText: Story = {
  beforeEach: () => serving(UNUSUAL_FILES),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: /^2\s*Files with unusual text/,
      }),
    );
    await expect(
      await canvas.findByRole('article', { name: 'docs/café/設計.md' }),
    ).toBeVisible();
  },
};

export const LargestStack: Story = {
  beforeEach: () => serving(largestStack()),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Settings part 1' }),
    ).toBeVisible();
  },
};

const servingInTurn = (...answers: ChangeStackResponseDto[]) => {
  let asked = 0;

  return useHandlers(
    api.get('/teams/:teamId/tasks/:taskId/change-stacks', () => {
      const stack = answers[Math.min(asked, answers.length - 1)];
      asked += 1;
      return json({ stacks: [stack] });
    }),
  );
};

const CHECKED_SOON: ChangeStackResponseDto = {
  ...CHECKOUT,
  check: {
    command: 'npm test',
    status: 'waiting',
    reason: null,
    whole: null,
    layers: [],
  },
};

const NEXT_POLL = { timeout: 8_000 };

export const ANewerChangeIsGenerated: Story = {
  args: { opened: 'fourthLayer' },
  beforeEach: () => servingInTurn(CHECKED_SOON, CHECKOUT_GENERATING),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Its change stack is being generated.',
        { exact: false },
        NEXT_POLL,
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Refund a payment' }),
    ).toBeVisible();
  },
};

export const ANewerChangeIsReady: Story = {
  args: { opened: 'fourthLayer' },
  beforeEach: () => servingInTurn(CHECKED_SOON, CHECKOUT_REPLACED),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Reply…' }),
    );
    await userEvent.type(
      canvas.getByRole('textbox', { name: 'Reply to the summary' }),
      'Name the limit',
    );
    await expect(
      await canvas.findByRole('button', { name: 'Show it' }, NEXT_POLL),
    ).toBeVisible();
    await expect(
      canvas.getByRole('textbox', { name: 'Reply to the summary' }),
    ).toHaveValue('Name the limit');
  },
};

export const ShowingTheNewerChange: Story = {
  ...ANewerChangeIsReady,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Show it' }, NEXT_POLL),
    );
    await expect(
      canvas.getByRole('button', { name: /^5\s*Refund a payment/ }),
    ).toHaveAttribute('aria-current', 'step');
    await expect(
      canvas.getByRole('heading', { name: 'Refund a payment' }),
    ).toBeVisible();
  },
};

export const OfflineThenOnline: Story = {
  args: { opened: 'fourthLayer' },
  beforeEach: () => {
    serving(CHECKOUT);
    useHandlers(
      api.post('/teams/:teamId/tasks/:taskId/review/comments', () =>
        onlineManager.isOnline()
          ? json({}, 201)
          : problem(503, 'There is no connection.'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Reply…' }),
    );
    const comment = canvas.getByRole('textbox', {
      name: 'Reply to the summary',
    });
    await userEvent.type(comment, 'Name the limit');

    onlineManager.setOnline(false);
    await userEvent.click(canvas.getByRole('button', { name: 'Reply' }));
    await expect(
      await screen.findByText('There is no connection.'),
    ).toBeVisible();
    await expect(comment).toHaveValue('Name the limit');
    await expect(
      canvas.getByRole('heading', { name: 'Refund a payment' }),
    ).toBeVisible();

    onlineManager.setOnline(true);
    await userEvent.click(canvas.getByRole('button', { name: 'Reply' }));
    await expect(
      await canvas.findByRole('button', { name: 'Reply…' }),
    ).toBeVisible();
  },
};

export const ByKeyboard: Story = {
  beforeEach: () => serving(CHECKOUT),
  play: async ({ canvas, userEvent }) => {
    (
      await canvas.findByRole('button', { name: /^2\s*Take a payment/ })
    ).focus();
    await userEvent.keyboard('{Enter}');
    await expect(
      await canvas.findByRole('heading', { name: 'Take a payment' }),
    ).toBeVisible();
    await userEvent.tab();
    await expect(
      canvas.getByRole('button', { name: /^3\s*Send a receipt/ }),
    ).toHaveFocus();
  },
};

export const OnAPhone: Story = {
  globals: { viewport: { value: 'mobile1' } },
  beforeEach: () => serving(CHECKOUT),
  play: async ({ canvas, userEvent }) => {
    const layers = await canvas.findByRole('button', {
      name: /^Count the cart\s*1 of 5/,
    });
    await userEvent.click(layers);
    await expect(layers).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(
      canvas.getByRole('button', { name: /^4\s*Refund a payment/ }),
    );
    await expect(layers).toHaveAttribute('aria-expanded', 'false');
    await expect(layers).toHaveAccessibleName(/^Refund a payment/);
    await expect(layers).toHaveFocus();
    await expect(document.documentElement.scrollWidth).toBe(
      document.documentElement.clientWidth,
    );
  },
};
