import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { usePlatformPool } from '@/hooks/usePlatformPool';

const POOL = { name: 'Cloud sandboxes', description: 'No setup.' };

const page = (over: Record<string, unknown> = {}) => ({
  id: 'sandboxes',
  label: 'Sandboxes',
  group: 'workspace',
  roles: ['owner', 'admin'],
  script: '/sandboxes/element.js',
  element: 'acme-sandboxes',
  platformPool: POOL,
  ...over,
});

const pages = vi.fn<() => unknown>();
const role = vi.fn<() => string | null>();

vi.mock('@/hooks/api/useCustomSettingsPages', () => ({
  useCustomSettingsPages: () => ({ data: pages() }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: role() === null ? undefined : { role: role() },
  }),
}));

const read = () =>
  renderHook(() => usePlatformPool('acme'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/w/acme/inbox/7?view=all']}>
        {children}
      </MemoryRouter>
    ),
  }).result.current;

beforeEach(() => {
  pages.mockReturnValue([page()]);
  role.mockReturnValue('owner');
});

describe('usePlatformPool', () => {
  it('leads to the page, which gets the way back here', () => {
    expect(read()).toEqual({
      ...POOL,
      path: '/w/acme/settings/custom/sandboxes?from=%2Fw%2Facme%2Finbox%2F7%3Fview%3Dall',
    });
  });

  it('leads nowhere for a role that does not see the page', () => {
    role.mockReturnValue('member');

    expect(read()).toEqual({ ...POOL, path: null });
  });

  it('is null until the role is known', () => {
    role.mockReturnValue(null);

    expect(read()).toBeNull();
  });

  it.each([undefined, [], [page({ platformPool: null })]])(
    'is null without a page that turns the pool on: %j',
    (given) => {
      pages.mockReturnValue(given);

      expect(read()).toBeNull();
    },
  );
});
