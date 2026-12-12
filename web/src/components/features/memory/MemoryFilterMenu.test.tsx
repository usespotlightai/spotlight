import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { MemoryFilterMenu } from '@/components/features/memory/MemoryFilterMenu';

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [
      {
        id: 'line_delivery',
        key: 'delivery',
        name: 'Delivery',
        stations: [
          {
            id: 'station_build',
            key: 'implementation',
            name: 'Implementation',
            kind: 'work',
          },
        ],
        reactions: [],
        repositories: [
          {
            fullName: 'acme/api',
            host: 'github',
            url: 'https://github.com/acme/api',
          },
        ],
      },
    ],
  }),
}));

function Where() {
  const location = useLocation();
  return <output aria-label="Where">{location.search}</output>;
}

const showing = (at = '/w/acme/team/team_1/memory') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route
          path="/w/:slug/team/:teamId/memory"
          element={
            <>
              <MemoryFilterMenu teamId="team_1" />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

const where = () => screen.getByRole('status', { name: 'Where' });

describe('MemoryFilterMenu', () => {
  it('keeps the filters out of the page until they are requested', async () => {
    showing();

    expect(
      screen.queryByRole('button', { name: 'Line: Every line' }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Filter memories' }),
    );

    expect(
      await screen.findByRole('button', { name: 'Line: Every line' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Station: Every station' }),
    ).toBeDisabled();
  });

  it('narrows the list to a line by its key, held in the address', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Filter memories' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Line: Every line' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Delivery' }),
    );

    expect(where()).toHaveTextContent('?line=delivery');
  });

  it('narrows the list to a station of the chosen line by its key', async () => {
    showing('/w/acme/team/team_1/memory?line=delivery');

    await userEvent.click(
      screen.getByRole('button', { name: 'Filter memories, 1 applied' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Station: Every station' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Implementation' }),
    );

    expect(where()).toHaveTextContent('?line=delivery&station=implementation');
  });

  it('searches the memories for words once they are entered', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Filter memories' }),
    );
    await userEvent.type(
      await screen.findByLabelText('Words'),
      'retries{Enter}',
    );

    expect(where()).toHaveTextContent('?search=retries');
  });

  it('says how many filters are narrowing the list', () => {
    showing('/w/acme/team/team_1/memory?repository=acme%2Fapi&search=retries');

    expect(
      screen.getByRole('button', { name: 'Filter memories, 2 applied' }),
    ).toHaveTextContent('2');
  });

  it('clears every filter at once', async () => {
    showing('/w/acme/team/team_1/memory?line=delivery&search=retries');

    await userEvent.click(
      screen.getByRole('button', { name: 'Filter memories, 2 applied' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Clear filters' }),
    );

    await waitFor(() => expect(where()).toBeEmptyDOMElement());
    expect(
      screen.getByRole('button', { name: 'Filter memories' }),
    ).toBeInTheDocument();
  });
});
