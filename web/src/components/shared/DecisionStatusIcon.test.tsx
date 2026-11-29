import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DecisionStatusIcon } from '@/components/shared/DecisionStatusIcon';

describe('DecisionStatusIcon', () => {
  it('draws a ring in the primary colour while it waits for someone', () => {
    const { container } = render(<DecisionStatusIcon status="pending" />);
    const icon = container.querySelector('[data-slot="decision-status"]');

    expect(icon).toHaveClass('text-primary');
    expect(icon?.querySelector('circle')).toHaveAttribute('fill', 'none');
    expect(icon?.querySelector('path')).toBeNull();
  });

  it('fills the circle with a check once approved, and with a faint cross once dismissed', () => {
    const { container, rerender } = render(
      <DecisionStatusIcon status="approved" />,
    );
    const icon = () => container.querySelector('[data-slot="decision-status"]');

    expect(icon()).toHaveAttribute('data-status', 'approved');
    expect(icon()?.querySelector('circle')).toHaveAttribute(
      'fill',
      'currentColor',
    );

    rerender(<DecisionStatusIcon status="dismissed" />);
    expect(icon()).toHaveClass('text-faint');
    expect(icon()?.querySelector('path')).toBeInTheDocument();
  });

  it('is hidden from assistive technology', () => {
    const { container } = render(<DecisionStatusIcon status="pending" />);

    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });
});
