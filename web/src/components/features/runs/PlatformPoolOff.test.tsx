import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { PlatformPoolOff } from '@/components/features/runs/PlatformPoolOff';

const role = vi.fn<() => string>();

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: role() } }),
}));

describe('PlatformPoolOff', () => {
  it.each([
    [
      'owner',
      '/on',
      'Turn on Cloud or add a host to start this run.',
      ['Turn on Cloud', 'add a host'],
    ],
    ['member', '/on', 'Turn on Cloud to start this run.', ['Turn on Cloud']],
    [
      'admin',
      null,
      'Add a host to start this run, or ask an owner to turn on Cloud.',
      ['Add a host'],
    ],
    [
      'member',
      null,
      'Ask an owner or admin to turn on Cloud to start this run.',
      [],
    ],
  ])(
    'offers what a %s can do with the page at %s',
    (given, path, text, links) => {
      role.mockReturnValue(given);
      const { container } = render(
        <MemoryRouter>
          <PlatformPoolOff
            slug="acme"
            platformPool={{ name: 'Cloud', description: 'No setup.', path }}
            what="run"
          />
        </MemoryRouter>,
      );

      expect(container).toHaveTextContent(text);
      expect(
        screen.queryAllByRole('link').map((link) => link.textContent),
      ).toEqual(links);
    },
  );
});
