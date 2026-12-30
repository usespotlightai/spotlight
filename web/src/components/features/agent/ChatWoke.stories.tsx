import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { ChatWoke } from '@/components/features/agent/ChatWoke';

const meta = {
  component: ChatWoke,
  args: { subject: 'Fix the build', count: 1, tookTooLong: false },
} satisfies Meta<typeof ChatWoke>;

export default meta;

type Story = StoryObj<typeof meta>;

export const WokeUp: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Woke up for “Fix the build”')).toBeVisible();
  },
};

export const TookTooLong: Story = {
  args: { tookTooLong: true },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        'Took too long to answer the question on “Fix the build”, so Spotlight stopped it. People can answer now.',
      ),
    ).toBeVisible();
  },
};

export const TookTooLongWithTwo: Story = {
  args: { subject: 'Fix the build, Add a login', count: 2, tookTooLong: true },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        'Took too long to answer the questions on “Fix the build, Add a login”, so Spotlight stopped it. People can answer what is still open.',
      ),
    ).toBeVisible();
  },
};
