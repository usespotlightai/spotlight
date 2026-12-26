import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RunnerChoice } from '@/components/features/onboarding/RunnerChoice';

const role = vi.fn<() => string>();
const fleet = vi.fn<() => unknown>();

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: role() } }),
}));

vi.mock('@/hooks/api/useRunners', () => ({
  useRunners: () => ({ data: fleet() }),
}));

const show = (path: string | null) =>
  render(
    <MemoryRouter>
      <RunnerChoice
        slug="acme"
        platformPool={{ name: 'Cloud', description: 'No setup.', path }}
      />
    </MemoryRouter>,
  );

const links = () =>
  screen.queryAllByRole('link').map((link) => link.textContent);

const ASK = 'Ask an owner or admin to set this up.';

beforeEach(() => {
  role.mockReturnValue('owner');
  fleet.mockReturnValue({ hosts: [], platformPoolOn: false });
});

describe('RunnerChoice', () => {
  it('offers the pool only once it is known to be off', () => {
    fleet.mockReturnValue(undefined);
    show('/on');

    expect(links()).toEqual(['Add a host']);
  });

  it('offers an admin who does not see the page only a host', () => {
    role.mockReturnValue('admin');
    show(null);

    expect(links()).toEqual(['Add a host']);
    expect(screen.queryByText(ASK)).toBeNull();
  });

  it('offers a member who sees the page only the pool', () => {
    role.mockReturnValue('member');
    show('/on');

    expect(links()).toEqual(['Turn on']);
    expect(screen.queryByText(ASK)).toBeNull();
  });

  it('counts the hosts that are online', () => {
    fleet.mockReturnValue({
      hosts: [{ online: true }, { online: false }],
      platformPoolOn: true,
    });
    show('/on');

    expect(screen.getByText('1 online')).toBeInTheDocument();
    expect(links()).toEqual([]);
  });
});
