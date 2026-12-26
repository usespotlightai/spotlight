import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { NoHostsYet } from '@/components/features/runners/NoHostsYet';

const ON = 'Turn on Cloud';
const ADD = 'Add the first host';

describe('NoHostsYet of a workspace that turns the platform pool on itself', () => {
  it.each([
    [
      true,
      '/on',
      false,
      'Turn on Cloud or add a host to start runs.',
      [ON, ADD],
    ],
    [false, '/on', false, 'Turn on Cloud to start runs.', [ON]],
    [true, null, false, 'Add a host, or ask an owner to turn on Cloud.', [ADD]],
    [false, null, false, 'Ask an owner to turn on Cloud or add a host.', []],
    [
      true,
      '/on',
      true,
      'Runs start in Cloud. Add a host to use your own computer too.',
      [ADD],
    ],
    [false, null, true, 'Runs start in Cloud.', []],
  ])(
    'says what fits the actions: adds hosts %s, page %s, pool on %s',
    (adds, path, poolOn, text, links) => {
      render(
        <MemoryRouter>
          <NoHostsYet
            slug="acme"
            adds={adds}
            platformPool={{ name: 'Cloud', description: 'No setup.', path }}
            poolOn={poolOn}
          />
        </MemoryRouter>,
      );

      expect(screen.getByText(text)).toBeInTheDocument();
      expect(
        screen.queryAllByRole('link').map((link) => link.textContent),
      ).toEqual(links);
    },
  );
});
