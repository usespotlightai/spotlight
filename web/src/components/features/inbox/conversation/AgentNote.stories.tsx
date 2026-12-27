import type { Meta, StoryContext, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import type { SendTaskMessageRequestDto } from '@/lib/api';
import { inboxItemPath } from '@/lib/inbox';
import { api, noContent, problem } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  ANSWERED_BY_AGENT_ID,
  withAgentNotes,
} from '@/mocks/world/agent-notes';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type Place = 'inbox' | 'task';

type AgentNoteArgs = {
  readonly place: Place;
  readonly answered: boolean;
};

const PATHS: Record<Place, string> = {
  inbox: inboxItemPath(SLUG, ANSWERED_BY_AGENT_ID),
  task: `/w/${SLUG}/team/${PLATFORM_ID}/tasks/task_rate_limits`,
};

const meta = {
  title: 'Inbox/Agent answers',
  ...pageStory<AgentNoteArgs>({
    states: ['data'],
    at: ({ place }) => PATHS[place],
    args: { place: 'inbox', answered: true },
    argTypes: {
      place: choice<Place>('Page', { inbox: 'Inbox', task: 'Task' }),
      answered: { name: 'Answered', control: 'boolean' },
    },
    world: ({ answered }) => withAgentNotes(answered),
  }),
} satisfies Meta<PageArgs & AgentNoteArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const correct = async ({
  canvas,
  userEvent,
}: Pick<StoryContext, 'canvas' | 'userEvent'>) => {
  await userEvent.click(await canvas.findByRole('button', { name: 'Correct' }));
  const box = await canvas.findByRole('textbox', {
    name: 'Correct Juno’s answer',
  });
  await waitFor(() => expect(box).toHaveFocus());
  await userEvent.type(box, 'Use a limit per team.{Enter}');
};

export const InTheInbox: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Keep the limit per API key/),
    ).toBeVisible();
    // Only the answer to the station can be corrected.
    await expect(
      await canvas.findAllByRole('button', { name: 'Correct' }),
    ).toHaveLength(1);
  },
};

export const OnTheTask: Story = {
  args: { place: 'task' },
  play: async (context) => {
    await InTheInbox.play?.(context);
    await expect(
      await context.canvas.findByText('@Juno can you answer this?'),
    ).toBeVisible();
  },
};

let sent: SendTaskMessageRequestDto | null = null;

export const Correcting: Story = {
  beforeEach: () => {
    sent = null;
    useHandlers(
      api.post<SendTaskMessageRequestDto>(
        '/teams/:teamId/tasks/:taskId/messages',
        async ({ request }) => {
          sent = await request.json();

          return noContent();
        },
      ),
    );
  },
  play: async (context) => {
    await correct(context);
    await waitFor(() =>
      expect(sent).toMatchObject({
        body: 'Use a limit per team.',
        corrects: true,
      }),
    );
    await expect(
      await context.canvas.findByRole('button', { name: 'Correct' }),
    ).toBeVisible();
  },
};

export const CorrectionRefused: Story = {
  beforeEach: () => {
    useHandlers(
      api.post('/teams/:teamId/tasks/:taskId/messages', () =>
        problem(409, 'The task is completed.'),
      ),
    );
  },
  play: async (context) => {
    await correct(context);
    await expect(
      await context.canvas.findByText('The task is completed.'),
    ).toBeVisible();
    // The words stay, so that they can be sent again.
    await expect(
      context.canvas.getByText('Use a limit per team.'),
    ).toBeVisible();
  },
};

export const StillAtWork: Story = {
  args: { answered: false },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/is working on this/)).toBeVisible();
  },
};
