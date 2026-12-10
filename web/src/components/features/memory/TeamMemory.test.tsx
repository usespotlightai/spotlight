import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TeamMemory } from '@/components/features/memory/TeamMemory';
import type { Memory, MemoryFilter } from '@/lib/memory';

const refetch = vi.fn();
const requested: MemoryFilter[] = [];
const memoriesState = {
  data: undefined as unknown,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  refetch,
};

vi.mock('@/hooks/api/useTeamMemories', () => ({
  useTeamMemories: (_teamId: string, filter: MemoryFilter) => {
    requested.push(filter);
    return memoriesState;
  },
}));
const linesState = {
  data: undefined as unknown,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  refetch: vi.fn(),
};
const LINES = [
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
];

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => linesState,
}));

const visibleRows = () =>
  Array.from(document.querySelectorAll('[data-slot="team-memory"]'));

const memory = (over: Partial<Memory> = {}): Memory => ({
  revisionId: 'revision_1',
  setId: 'set_team',
  key: 'branch-names',
  body: 'Name branches after the ticket.',
  content: 'Name branches after the ticket.\n',
  scope: 'team',
  repository: null,
  paths: [],
  file: {
    repository: 'acme/handbook',
    path: 'memory/core/branch-names.md',
  },
  writable: true,
  stoodFrom: '2026-09-27T10:00:00.000Z',
  stoodUntil: null,
  runs: 0,
  ...over,
});

function Where() {
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <>
      <output aria-label="Where">{location.search}</output>
      <button
        type="button"
        onClick={() => void navigate('?memory=delivery%2Fuploads')}
      >
        Follow a link to delivery/uploads
      </button>
    </>
  );
}

const showing = (at = '/w/acme/team/team_1/memory') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route
          path="/w/:slug/team/:teamId/memory"
          element={
            <>
              <TeamMemory teamId="team_1" />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

const UPLOADS: Partial<Memory> = {
  revisionId: 'revision_2',
  setId: 'set_station',
  key: 'delivery/implementation/uploads',
  body: 'Retry uploads in the request.',
  scope: 'station',
  repository: 'acme/api',
  paths: ['src/uploads.ts'],
};

beforeEach(() => {
  requested.length = 0;
  memoriesState.data = undefined;
  memoriesState.isPending = false;
  memoriesState.errorUpdateCount = 0;
  linesState.data = LINES;
  linesState.isPending = false;
  linesState.errorUpdateCount = 0;
});

describe('TeamMemory', () => {
  it('lists every standing memory by its key, saying where it applies', () => {
    memoriesState.data = [memory(), memory(UPLOADS)];

    showing();

    expect(visibleRows()).toHaveLength(2);
    expect(visibleRows()[1]).toHaveTextContent(
      'delivery/implementation/uploads',
    );
    const places = screen.getAllByRole('list', { name: 'Where it applies' });
    expect(places[0]).toHaveTextContent('The whole team');
    expect(places[1]).toHaveTextContent(
      'Delivery › Implementation › acme/api › src/uploads.ts',
    );
  });

  it('names a line by its key when the line is gone', () => {
    memoriesState.data = [
      memory({ key: 'retired-line/uploads', scope: 'line' }),
    ];

    showing();

    expect(
      screen.getByRole('list', { name: 'Where it applies' }),
    ).toHaveTextContent('retired-line');
  });

  it('asks for the memories the address filters by', () => {
    memoriesState.data = [];

    showing('/w/acme/team/team_1/memory?line=delivery&search=retries');

    expect(requested[0]).toEqual({
      line: 'delivery',
      station: null,
      repository: null,
      search: 'retries',
    });
  });

  it('collapses a branch of where an opened memory applies', async () => {
    memoriesState.data = [memory(UPLOADS)];
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: /Retry uploads in the request/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Hide what is under acme/api' }),
    );

    expect(
      screen.getByRole('button', { name: 'Show what is under acme/api' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens and closes a memory wherever its row is clicked', async () => {
    memoriesState.data = [memory()];
    showing();
    const toggle = screen.getByRole('button', {
      name: /Name branches after the ticket/,
    });

    await userEvent.click(screen.getByText('branch-names'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(screen.getByText('branch-names'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps one memory open at a time', async () => {
    memoriesState.data = [memory(), memory(UPLOADS)];
    showing();
    const first = screen.getByRole('button', {
      name: /Name branches after the ticket/,
    });
    const second = screen.getByRole('button', {
      name: /Retry uploads in the request/,
    });

    await userEvent.click(first);
    await userEvent.click(second);

    expect(second).toHaveAttribute('aria-expanded', 'true');
    expect(first).toHaveAttribute('aria-expanded', 'false');
  });

  it('links an opened memory to its file on GitHub', async () => {
    memoriesState.data = [memory()];
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: /Name branches after the ticket/ }),
    );

    expect(
      screen.getByRole('link', { name: 'Edit on GitHub' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/acme/handbook/edit/HEAD/memory/core/branch-names.md',
    );
  });

  it('offers no GitHub link where Spotlight cannot write to the file', async () => {
    memoriesState.data = [memory({ writable: false })];
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: /Name branches after the ticket/ }),
    );

    expect(
      screen.queryByRole('link', { name: 'Edit on GitHub' }),
    ).not.toBeInTheDocument();
  });

  it('says the team remembers nothing, and where memories come from', () => {
    memoriesState.data = [];
    showing();

    expect(screen.getByText('No memories yet')).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'spotlight_memories' }),
    ).toBeVisible();
  });

  it('says nothing matches when filtered', () => {
    memoriesState.data = [];
    showing('/w/acme/team/team_1/memory?search=nothing');

    expect(screen.getByText('No memories match.')).toBeVisible();
  });

  it('keeps its shape while it loads', () => {
    memoriesState.isPending = true;
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading the team’s memory' }),
    ).toBeInTheDocument();
  });

  it('offers to try again when the memory could not be loaded', async () => {
    memoriesState.errorUpdateCount = 1;
    showing();

    await userEvent.click(screen.getByRole('button', { name: /Try again/ }));

    expect(refetch).toHaveBeenCalled();
  });

  it('shows how many runs have used each memory', () => {
    memoriesState.data = [memory({ runs: 3 }), memory(UPLOADS)];

    showing();

    const rows = visibleRows();
    expect(rows[0]).toHaveTextContent(/3$/);
    expect(rows[1]).toHaveTextContent(/0$/);
  });

  it('opens the memory a link names by its key, among the rest', () => {
    memoriesState.data = [memory(), memory(UPLOADS)];

    showing(
      '/w/acme/team/team_1/memory?memory=delivery%2Fimplementation%2Fuploads',
    );

    expect(visibleRows()).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: /Retry uploads in the request/ }),
    ).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens whichever memory a later link names', async () => {
    memoriesState.data = [
      memory(),
      memory({ ...UPLOADS, key: 'delivery/uploads', scope: 'line' }),
    ];
    showing('/w/acme/team/team_1/memory?memory=branch-names');

    await userEvent.click(
      screen.getByRole('button', { name: 'Follow a link to delivery/uploads' }),
    );

    expect(
      screen.getByRole('button', { name: /Retry uploads in the request/ }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByRole('button', { name: /Name branches after the ticket/ }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps its shape while the lines load', () => {
    memoriesState.data = [memory()];
    linesState.data = undefined;
    linesState.isPending = true;
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading the team’s memory' }),
    ).toBeInTheDocument();
  });

  it('offers to try again when the lines could not be loaded', async () => {
    memoriesState.data = [memory()];
    linesState.data = undefined;
    linesState.errorUpdateCount = 1;
    showing();

    await userEvent.click(screen.getByRole('button', { name: /Try again/ }));

    expect(linesState.refetch).toHaveBeenCalled();
  });
});
