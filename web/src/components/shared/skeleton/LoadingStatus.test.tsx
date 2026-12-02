import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';

describe('LoadingStatus', () => {
  it('says in text what is loading, and marks the region busy', () => {
    render(
      <LoadingStatus label="Loading the tokens">
        <Skeleton />
      </LoadingStatus>,
    );

    const status = screen.getByRole('status', { name: 'Loading the tokens' });
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveTextContent('Loading the tokens');
  });
});
