import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { InfoTooltip } from '@/components/shared/InfoTooltip';
import { TooltipProvider } from '@/components/ui/tooltip';

describe('InfoTooltip', () => {
  it('gives the focusable icon a role and a name, described by the tooltip', () => {
    render(
      <TooltipProvider>
        <InfoTooltip tooltip="Runs that ended in the period." />
      </TooltipProvider>,
    );

    const icon = screen.getByRole('img', { name: 'More information' });
    expect(icon).toHaveAttribute('tabindex', '0');
    expect(icon).toHaveAccessibleDescription('Runs that ended in the period.');
  });
});
