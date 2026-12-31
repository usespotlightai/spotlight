import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { HoldMarker } from '@/components/features/inbox/conversation/HoldMarker';
import type { Note } from '@/lib/inbox';

const note: Note = {
  position: 3,
  kind: 'passed',
  form: 'resumed',
  voice: 'person',
  station: 'Implementation',
  stationColor: '#5c66d9',
  stationPosition: 2,
  runId: null,
  body: '',
  attachments: [],
  at: '2026-11-16T09:00:00.000Z',
  author: { id: 'user_sam', name: 'Sam Rivera', image: null },
  agent: null,
  tagged: [],
  agentThread: null,
  viewOn: null,
  coAuthors: [],
  source: null,
  deferredTo: null,
  approval: null,
  failure: null,
  connection: null,
  resumption: { next: 'continue', station: 'Implementation', summary: null },
  move: null,
  suggestsClosing: false,
};

const meta = {
  component: HoldMarker,
  args: { note },
} satisfies Meta<typeof HoldMarker>;

export default meta;

type Story = StoryObj<typeof meta>;

export const OnHold: Story = {
  args: { note: { ...note, form: 'held', resumption: null } },
};

export const ResumedByAPerson: Story = {
  args: {
    note: {
      ...note,
      resumption: {
        next: 'move-on',
        station: 'Review',
        summary: 'I bounded the queue.',
      },
    },
  },
};

// Nobody let the task go: the person who held it was suspended, or its pull request merged.
export const EndedByItself: Story = {
  args: { note: { ...note, voice: 'world', author: null } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('The hold ended. Running again at Implementation.'),
    ).toBeVisible();
  },
};
