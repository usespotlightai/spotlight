import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, screen, waitFor, within } from 'storybook/test';

import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import type { Mention } from '@/lib/mention';

const TEAM: readonly Mention[] = [
  {
    kind: 'agent',
    id: 'juno',
    name: 'Juno',
    look: { shape: 'flower', color: '#F19D3A' },
  },
  {
    kind: 'agent',
    id: 'milo',
    name: 'Milo',
    look: { shape: 'diamond', color: '#E94045' },
  },
  { kind: 'person', id: 'maya', name: 'Maya Chen', image: null },
  { kind: 'person', id: 'judith', name: 'Judith Okafor', image: null },
];

function Tagging({ mentions }: { mentions: readonly Mention[] }) {
  const [sent, setSent] = useState('');

  return (
    <div className="mx-auto flex h-dvh max-w-xl flex-col justify-end gap-3 p-6">
      <output aria-label="Sent" className="text-sm">
        {sent}
      </output>
      <ChatInput
        slug="acme"
        label="Message"
        placeholder="Write a message…"
        pending={false}
        settings={null}
        mentions={mentions}
        onSend={({ body }) => setSent(body)}
      />
    </div>
  );
}

const meta = {
  component: Tagging,
  args: { mentions: TEAM },
} satisfies Meta<typeof Tagging>;

export default meta;

type Story = StoryObj<typeof meta>;

export const EverybodyAtTheAt: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByRole('textbox'), 'Please ask @');
    const menu = within(
      await screen.findByRole('listbox', { name: 'Tag somebody' }),
    );
    await expect(
      menu.getAllByRole('option').map((each) => each.textContent),
    ).toEqual(['Juno', 'Milo', 'MMaya Chen', 'JJudith Okafor']);
  },
};

export const ChoosingWithTheKeyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const box = canvas.getByRole('textbox');
    await userEvent.type(box, 'Please ask @ju');
    await screen.findByRole('listbox', { name: 'Tag somebody' });
    await userEvent.keyboard('{ArrowDown}{Enter}');
    // The Enter chose the name and sent nothing.
    await waitFor(() =>
      expect(box).toHaveTextContent('Please ask @Judith Okafor'),
    );
    await expect(canvas.getByLabelText('Sent')).toBeEmptyDOMElement();
    await userEvent.keyboard('about it{Enter}');
    await waitFor(() =>
      expect(canvas.getByLabelText('Sent')).toHaveTextContent(
        'Please ask @Judith Okafor about it',
      ),
    );
  },
};

export const ChoosingWithTheMouse: Story = {
  play: async ({ canvas, userEvent }) => {
    const box = canvas.getByRole('textbox');
    await userEvent.type(box, '@');
    await userEvent.click(await screen.findByRole('option', { name: 'Milo' }));
    await waitFor(() => expect(box).toHaveTextContent('@Milo'));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await expect(box).toHaveFocus();
  },
};

export const NobodyWithThatName: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByRole('textbox'), 'See @scope{Enter}');
    await expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() =>
      expect(canvas.getByLabelText('Sent')).toHaveTextContent('See @scope'),
    );
  },
};
