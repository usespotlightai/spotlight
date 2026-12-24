import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';

describe('LoadingStatus', () => {
  it('says in text what is loading, without marking the region busy', () => {
    render(
      <LoadingStatus label="Loading the tokens">
        <Skeleton />
      </LoadingStatus>,
    );

    const status = screen.getByRole('status', { name: 'Loading the tokens' });
    expect(status).not.toHaveAttribute('aria-busy');
    expect(status).toHaveTextContent('Loading the tokens');
  });

  it('says that nothing was loaded yet when the browser stays offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(
      <LoadingStatus label="Loading the runs">
        <p>rows</p>
      </LoadingStatus>,
    );
    expect(screen.getByText('rows')).toBeInTheDocument();

    expect(
      await screen.findByText('Not loaded yet. You are offline.', undefined, {
        timeout: 2000,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText('rows')).not.toBeInTheDocument();
  });
});
