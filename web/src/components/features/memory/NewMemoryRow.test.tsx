import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NewMemoryRow } from '@/components/features/memory/NewMemoryRow';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { partial } from '@/test/partial';

const mutate = vi.fn();

vi.mock('@/hooks/api/useWriteMemory', () => ({
  useWriteMemory: () => ({ mutate, isPending: false }),
}));
vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => ({ data: { user: { name: 'Ada Lovelace', image: null } } }),
}));

const LINES = [
  partial<LineResponseDto>({
    id: 'line_delivery',
    key: 'delivery',
    name: 'Delivery',
    stations: [
      partial<StationResponseDto>({
        id: 'station_build',
        name: 'Implementation',
        kind: 'work',
      }),
    ],
    reactions: [],
    repositories: [
      {
        fullName: 'acme/api',
        host: 'github',
        url: 'https://github.com/acme/api',
      },
    ],
  }),
];

const onDone = vi.fn();

const showing = () =>
  render(
    <ul>
      <NewMemoryRow teamId="team_1" lines={LINES} onDone={onDone} />
    </ul>,
  );

beforeEach(() => {
  mutate.mockReset();
  onDone.mockReset();
});

describe('NewMemoryRow', () => {
  it('writes a memory for the whole team by default, approved by whoever writes it', async () => {
    showing();

    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();

    await userEvent.type(
      screen.getByRole('textbox', { name: 'What the team should remember' }),
      '  Name branches after the ticket.  ',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(mutate).toHaveBeenCalledWith(
      {
        teamId: 'team_1',
        memory: {
          kind: 'preference',
          body: 'Name branches after the ticket.',
          lineId: null,
          stationId: null,
          repository: null,
          paths: [],
        },
      },
      { onSuccess: onDone },
    );
  });

  it('saves nothing without saying what to remember', () => {
    showing();

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('offers a station and paths only once a line and repository are chosen', () => {
    showing();

    expect(screen.getByRole('button', { name: /^Station/ })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Paths' })).toBeDisabled();
  });

  it('gives up on Escape', async () => {
    showing();

    await userEvent.type(
      screen.getByRole('textbox', { name: 'What the team should remember' }),
      '{Escape}',
    );

    expect(onDone).toHaveBeenCalled();
  });
});

function Writing() {
  const [writing, setWriting] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setWriting(true)}>
        Write a memory
      </button>
      <ul>
        {writing && (
          <NewMemoryRow
            teamId="team_1"
            lines={LINES}
            onDone={() => setWriting(false)}
          />
        )}
      </ul>
    </>
  );
}

describe('NewMemoryRow focus', () => {
  it('returns focus to Write a memory when Escape closes the row', async () => {
    const user = userEvent.setup();
    render(<Writing />);

    await user.tab();
    await user.keyboard('{Enter}');
    expect(
      screen.getByRole('textbox', { name: 'What the team should remember' }),
    ).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(
      screen.queryByRole('textbox', { name: 'What the team should remember' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Write a memory' }),
    ).toHaveFocus();
  });
});
