import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect } from 'storybook/test';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { Button } from '@/components/ui/button';
import {
  AGENT_MOODS,
  AGENT_SHAPES,
  type AgentMood,
  type AgentShape,
} from '@/lib/agent-avatar';
import { MOOD_WORDS } from '@/lib/team-agent';

const COLORS: Record<AgentShape, string> = {
  flower: '#F19D3A',
  diamond: '#E94045',
  square: '#1D9E75',
  clover: '#639922',
  star: '#3C82F5',
};

type GalleryProps = { mood: AgentMood; still: boolean };

function Gallery({ mood: first, still }: GalleryProps) {
  const [mood, setMood] = useState(first);

  return (
    <div className="flex flex-col gap-8 bg-card p-8">
      <div className="flex flex-wrap gap-2">
        {AGENT_MOODS.map((each) => (
          <Button
            key={each}
            type="button"
            variant={each === mood ? 'default' : 'outline'}
            aria-pressed={each === mood}
            onClick={() => setMood(each)}
          >
            {MOOD_WORDS[each]}
          </Button>
        ))}
      </div>

      <ul className="flex flex-wrap gap-8">
        {AGENT_SHAPES.map((shape) => (
          <li key={shape} className="flex flex-col items-center gap-3">
            <AgentAvatar
              look={{ shape, color: COLORS[shape] }}
              mood={mood}
              still={still}
              className="size-28"
            />
            <AgentAvatar
              look={{ shape, color: COLORS[shape] }}
              mood={mood}
              still={still}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

const meta = {
  title: 'Team/Agents/Avatar',
  component: Gallery,
  args: { mood: 'idle', still: false },
} satisfies Meta<typeof Gallery>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Shapes: Story = {
  play: async ({ canvas, userEvent }) => {
    const working = canvas.getByRole('button', { name: 'Working' });
    await userEvent.click(working);
    await expect(working).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(canvas.getByRole('button', { name: 'Ready' }));
  },
};

export const Still: Story = {
  args: { still: true },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole('listitem')).toHaveLength(
      AGENT_SHAPES.length,
    );
  },
};
