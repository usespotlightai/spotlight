import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';

describe('LoadingStatus', () => {
  it('says in text what is loading, without marking the region busy', () => {
    render(
      <LoadingStatus label="Loading tokens">
        <Skeleton />
      </LoadingStatus>,
    );

    const status = screen.getByRole('status', { name: 'Loading tokens' });
    expect(status).not.toHaveAttribute('aria-busy');
    expect(status).toHaveTextContent('Loading tokens');
  });

  it('says that nothing was loaded yet when the browser stays offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(
      <LoadingStatus label="Loading runs">
        <p>rows</p>
      </LoadingStatus>,
    );
    expect(screen.getByText('rows')).toBeInTheDocument();

    expect(
      await screen.findByText(
        'Connect to the internet to load this content.',
        undefined,
        {
          timeout: 2000,
        },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('rows')).not.toBeInTheDocument();
  });
});
