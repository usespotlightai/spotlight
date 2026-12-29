import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NewerStackNotice } from '@/components/features/changes/NewerStackNotice';
import {
  CHECKOUT_FOR_ANOTHER_DRAFT,
  CHECKOUT_GENERATING,
} from '@/test/fixtures/change-stack-cases';

vi.mock('@/hooks/api/useHarnesses', () => ({ useHarnesses: () => ({}) }));

describe('NewerStackNotice', () => {
  it('says what the newer stack waits for, and that it is generated only when it does not wait', () => {
    const { rerender } = render(
      <NewerStackNotice newer={CHECKOUT_FOR_ANOTHER_DRAFT} onShow={vi.fn()} />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'A newer change is here. Waiting for another change stack of the same change, so Spotlight can reuse its layers.',
    );

    rerender(<NewerStackNotice newer={CHECKOUT_GENERATING} onShow={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'A newer change is here. Its change stack is being generated.',
    );
  });
});
