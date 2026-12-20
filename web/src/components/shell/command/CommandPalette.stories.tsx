import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, within } from 'storybook/test';

import { inboxPath } from '@/lib/inbox';
import { SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Shell/CommandPalette',
  ...pageStory({ states: ['data'], at: inboxPath(SLUG) }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const finds = (words: string, heading: string, name: RegExp): Story => ({
  play: async ({ canvas, userEvent }) => {
    await canvas.findByRole('link', { name: /Inbox/ });
    await userEvent.keyboard('{Meta>}k{/Meta}');
    const palette = await screen.findByRole('dialog', { name: 'Search' });
    await userEvent.type(within(palette).getByRole('combobox'), words);

    const group = await within(palette).findByRole('group', { name: heading });
    await expect(
      within(group).getAllByRole('option', { name })[0],
    ).toBeVisible();
  },
});

export const ACompletedTask = finds(
  'disk filling',
  'Completed tasks',
  /Worker disk filling up on eu-west-1/,
);

export const AnOpenTaskByItsDescription = finds(
  'saved card',
  'Tasks',
  /Flaky checkout test on CI/,
);

export const AChat = finds('retries pile', 'Chats', /Why do retries pile up\?/);

export const AMemory = finds(
  '410 gone',
  'Memories',
  /A 410 Gone from a webhook endpoint/,
);

export const APattern = finds(
  'milliseconds',
  'Patterns',
  /Agents read Retry-After as milliseconds/,
);

export const ARunByItsTask = finds(
  'flaky checkout',
  'Runs',
  /Flaky checkout test on CI/,
);
