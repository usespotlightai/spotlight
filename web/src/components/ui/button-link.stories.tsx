import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { MemoryRouter } from 'react-router';

import { ButtonLink } from '@/components/ui/button-link';

const VARIANTS = ['default', 'outline', 'ghost', 'destructive'] as const;

const SIZES = ['sm', 'md', 'lg'] as const;

function Grid() {
  return (
    <MemoryRouter>
      <div className="flex flex-col gap-4 bg-background p-6">
        {VARIANTS.map((variant) => (
          <div key={variant} className="flex items-center gap-3">
            {SIZES.map((size) => (
              <ButtonLink key={size} to="/" variant={variant} size={size}>
                Open the team
              </ButtonLink>
            ))}
            <ButtonLink
              href="https://github.com"
              variant={variant}
              size="md"
            >
              Open on GitHub
            </ButtonLink>
          </div>
        ))}
      </div>
    </MemoryRouter>
  );
}

const meta = {
  title: 'Shared/Button link',
  component: Grid,
} satisfies Meta<typeof Grid>;

export default meta;

type Story = StoryObj<typeof meta>;

const grid: Story['play'] = async ({ canvas }) => {
    await expect(
      canvas.getAllByRole('link', { name: 'Open the team' }),
    ).toHaveLength(12);
    for (const link of canvas.getAllByRole('link', { name: 'Open on GitHub' })) {
      await expect(link).toHaveAttribute('href', 'https://github.com');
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
