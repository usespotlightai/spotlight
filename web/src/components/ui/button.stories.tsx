import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';

const VARIANTS = ['default', 'outline', 'ghost', 'destructive'] as const;

const SIZES = ['sm', 'md', 'lg'] as const;

const ICON_SIZES = ['icon-sm', 'icon-md', 'icon-lg'] as const;

function Grid() {
  return (
    <div className="flex flex-col gap-4 bg-background p-6">
      {VARIANTS.map((variant) => (
        <div key={variant} className="flex items-center gap-3">
          {SIZES.map((size) => (
            <Button key={size} variant={variant} size={size}>
              Create a task
            </Button>
          ))}
          {ICON_SIZES.map((size) => (
            <Button
              key={size}
              variant={variant}
              size={size}
              aria-label="Create a task"
            >
              <Plus aria-hidden />
            </Button>
          ))}
          <Button variant={variant} disabled>
            Disabled
          </Button>
          <Button variant={variant} aria-current="page">
            Selected
          </Button>
        </div>
      ))}
    </div>
  );
}

const meta = {
  title: 'Shared/Button',
  component: Grid,
} satisfies Meta<typeof Grid>;

export default meta;

type Story = StoryObj<typeof meta>;

const grid: Story['play'] = async ({ canvas }) => {
    await expect(
      canvas.getAllByRole('button', { name: 'Create a task' }),
    ).toHaveLength(24);
    for (const button of canvas.getAllByRole('button', { name: 'Disabled' })) {
      await expect(button).toBeDisabled();
    }
    for (const button of canvas.getAllByRole('button', { name: 'Selected' })) {
      await expect(button).toHaveAttribute('aria-current', 'page');
    }
};

export const Variants: Story = { play: grid };

export const InDark: Story = {
  beforeEach: () => {
    document.documentElement.classList.add('dark');

    return () => document.documentElement.classList.remove('dark');
  },
  play: async (context) => {
    await expect(document.documentElement).toHaveClass('dark');
    await grid?.(context);
  },
};
