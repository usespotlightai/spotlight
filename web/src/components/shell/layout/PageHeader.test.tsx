import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';

describe('PageHeader', () => {
  it('titles the view', () => {
    render(<PageHeader title="Agent" />);

    expect(screen.getByRole('heading', { name: 'Agent' })).toBeInTheDocument();
  });

  it('renders the actions it is given', () => {
    render(
      <PageHeader
        title="Agent"
        actions={<button type="button">Filter</button>}
      />,
    );

    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
  });

  it('keeps the bar but leaves out the heading when there is no title', () => {
    const { container } = render(<PageHeader />);

    expect(container.querySelector('header')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('leaves out the actions area when there are none', () => {
    const { container } = render(<PageHeader title="Agent" />);

    expect(container.querySelector('header')?.children).toHaveLength(1);
  });
  it('leaves the heading to the page where the page names itself', () => {
    render(<PageHeader title="Delivery" heading={false} />);

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent('Delivery');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('makes the current crumb the H1 and keeps the trail as navigation', () => {
    render(
      <MemoryRouter>
        <PageHeader
          title={
            <Breadcrumbs
              namesTab={false}
              segments={[
                { label: 'Platform', avatar: 'Platform', to: '/team' },
                { label: 'Delivery' },
              ]}
            />
          }
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Delivery/);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName(
      'Delivery',
    );
  });

  it('keeps a linked current crumb as the H1', () => {
    render(
      <MemoryRouter>
        <PageHeader
          title={
            <Breadcrumbs
              namesTab={false}
              segments={[{ label: 'Inbox', to: '/w/acme/inbox' }]}
            />
          }
        />
      </MemoryRouter>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Inbox' });
    expect(heading).toContainElement(
      screen.getByRole('link', { name: 'Inbox' }),
    );
  });

  it('keeps every crumb out of the headings where the page names itself', () => {
    render(
      <MemoryRouter>
        <PageHeader
          heading={false}
          title={
            <Breadcrumbs
              namesTab={false}
              segments={[{ label: 'Platform', to: '/team' }, { label: 'Task' }]}
            />
          }
        />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
