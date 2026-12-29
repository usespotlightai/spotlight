import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { WorldMessage } from '@/components/features/inbox/conversation/WorldMessage';

const FAILURE = [
  'Failed: generate.',
  '**generate** failed at the step "The committed client matches the schema". The end of its log:',
  '```',
  ...Array.from(
    { length: 20 },
    (_, line) => `-   line ${line + 1} of the diff`,
  ),
  '```',
].join('\n');

function Messages() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <WorldMessage
        at="2026-08-29T12:00:00.000Z"
        body={FAILURE}
        attachments={[]}
        authors={[]}
        source={{ integration: 'github', name: 'GitHub', logo: null }}
        deferredTo={null}
      />
      <WorldMessage
        at="2026-08-29T12:00:00.000Z"
        body="The checks passed."
        attachments={[]}
        authors={[]}
        source={{ integration: 'github', name: 'GitHub', logo: null }}
        deferredTo={null}
      />
    </div>
  );
}

const meta = {
  title: 'Team/Runs/Run/Long messages',
  component: Messages,
} satisfies Meta<typeof Messages>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Show the whole message' }),
    ).toBeVisible();
    await expect(canvas.getByText('The checks passed.')).toBeVisible();
  },
};

export const Expanded: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Show the whole message' }),
    );
    const less = await canvas.findByRole('button', {
      name: 'Show less of the message',
      expanded: true,
    });
    await waitFor(() => expect(less).toBeVisible());
  },
};
