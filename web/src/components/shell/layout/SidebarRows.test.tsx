import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { DisclosureRow } from '@/components/shell/layout/DisclosureRow';
import { SidebarLink } from '@/components/shell/layout/SidebarLink';
import { SidebarSearch } from '@/components/shell/layout/SidebarSearch';

const RING = ['focus-visible:ring-2', 'focus-visible:ring-ring'];

describe('sidebar rows', () => {
  it('show a focus ring on Search', () => {
    render(<SidebarSearch onOpen={() => {}} />);

    expect(screen.getByRole('button', { name: /Search/ })).toHaveClass(...RING);
  });

  it('show a focus ring on a disclosure row', () => {
    render(<DisclosureRow label="Lines" open onToggle={() => {}} />);

    expect(screen.getByRole('button', { name: /Lines/ })).toHaveClass(...RING);
  });

  it('show a focus ring on a link, whether or not it is current', () => {
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <SidebarLink to="/inbox">Inbox</SidebarLink>
        <SidebarLink to="/agents">Agents</SidebarLink>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Inbox' })).toHaveClass(...RING);
    expect(screen.getByRole('link', { name: 'Agents' })).toHaveClass(...RING);
  });
});
