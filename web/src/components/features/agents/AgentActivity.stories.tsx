import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { AgentActivity } from '@/components/features/agents/AgentActivity';
import type { TeamAgent } from '@/lib/team-agent';
import { JUNO } from '@/mocks/world/team-agents';

const AT_REST: TeamAgent = { ...JUNO, mood: 'idle', doing: null };

const STATES: readonly TeamAgent[] = [
  JUNO,
  { ...AT_REST, mood: 'working', inThread: { kind: 'you', name: null } },
  {
    ...AT_REST,
    mood: 'working',
    inThread: { kind: 'person', name: 'Priya Nair' },
  },
  { ...AT_REST, mood: 'working', inThread: { kind: 'team', name: null } },
  { ...AT_REST, mood: 'thinking' },
  { ...AT_REST, mood: 'queued' },
  { ...AT_REST, mood: 'waiting', waitsFor: { kind: 'you', name: null } },
  { ...AT_REST, mood: 'waiting', waitsFor: { kind: 'team', name: null } },
  {
    ...AT_REST,
    mood: 'waiting',
    waitsFor: { kind: 'person', name: 'Priya Nair' },
  },
  { ...AT_REST, mood: 'stuck' },
  { ...AT_REST, mood: 'merged' },
  { ...AT_REST, mood: 'asleep' },
  { ...AT_REST, paused: true },
  { ...AT_REST, atCeiling: true },
  AT_REST,
];

function Activities({ agents }: { agents: readonly TeamAgent[] }) {
  return (
    <div className="flex w-80 flex-col gap-3 bg-background p-5">
      {agents.map((agent) => (
        <AgentActivity key={JSON.stringify(agent)} agent={agent} />
      ))}
    </div>
  );
}

const meta = {
  title: 'Team/Agents/Activity',
  component: Activities,
  args: { agents: STATES },
} satisfies Meta<typeof Activities>;

export default meta;

type Story = StoryObj<typeof meta>;

export const EveryState: Story = {
  play: async ({ canvas, canvasElement }) => {
    await expect(
      [...canvasElement.querySelectorAll('p')].map((line) => line.textContent),
    ).toEqual([
      'Reading last night’s failed builds…',
      'Working in your thread…',
      'Working in a thread with Priya Nair…',
      'Working in a thread…',
      'Thinking…',
      'Queued',
      'Waiting for you',
      'Waiting for the team',
      'Waiting for Priya Nair',
      'Stuck',
      'Task merged',
      'Asleep',
      'Paused',
      'At its ceiling',
      'Ready',
    ]);
    await expect(canvas.getByText('Thinking…')).toHaveClass('step-shine');
    await expect(canvas.getByText('Queued')).not.toHaveClass('step-shine');
    await expect(canvas.getByText('Ready')).not.toHaveClass('step-shine');
  },
};

export const LongSentence: Story = {
  args: {
    agents: [
      {
        ...JUNO,
        doing:
          'Comparing the failed builds of the last two weeks with the changes that were merged before them',
      },
    ],
  },
  play: async ({ canvas }) => {
    const line = canvas.getByText(/^Comparing the failed builds/);
    await expect(line.scrollWidth).toBeGreaterThan(line.clientWidth);
    await expect(line).toHaveAttribute('title', line.textContent);
  },
};
