import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { CrumbHeadingContext } from '@/components/shell/layout/crumb-heading';

describe('Breadcrumbs', () => {
  it('names each crumb in full for when the pane cuts it short', () => {
    render(
      <MemoryRouter>
        <Breadcrumbs
          namesTab={false}
          segments={[
            { label: 'Platform', to: '/team' },
            { label: 'Upgrade the Postgres driver' },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Platform' })).toHaveAttribute(
      'title',
      'Platform',
    );
    expect(screen.getByTitle('Upgrade the Postgres driver')).toHaveTextContent(
      'Upgrade the Postgres driver',
    );
  });

  it('shows each label whole and leaves the cut to the pane', () => {
    const leaf =
      'Tune the retry backoff, one pass at a time, until the queue drains';

    render(
      <MemoryRouter>
        <Breadcrumbs
          namesTab={false}
          segments={[{ label: 'Agent', to: '/agent' }, { label: leaf }]}
        />
      </MemoryRouter>,
    );

    expect(screen.getAllByTitle(leaf)).toHaveLength(1);
    expect(screen.getAllByTitle('Agent')).toHaveLength(1);
    expect(screen.getByTitle(leaf)).toHaveTextContent(leaf);
  });

  it('sizes a linked current crumb on its heading, not again on the link', () => {
    render(
      <MemoryRouter>
        <CrumbHeadingContext value>
          <Breadcrumbs
            namesTab={false}
            segments={[
              { label: 'Platform', to: '/team' },
              { label: 'Page not found', to: '/team/missing' },
            ]}
          />
        </CrumbHeadingContext>
      </MemoryRouter>,
    );

    const heading = screen.getByRole('heading', {
      level: 1,
      name: 'Page not found',
    });
    const link = screen.getByRole('link', { name: 'Page not found' });
    expect(heading).toContainElement(link);
    expect(heading).toHaveClass('min-w-16');
    expect(link).not.toHaveClass('min-w-16');
    expect(link).toHaveClass('min-w-0');
  });
});
