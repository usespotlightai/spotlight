import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BoardChangesResponseDto, TaskResponseDto } from '@/lib/api';
import { readBoard } from '@/lib/board-sync';
import { withSentRequest } from '@/lib/request-failure';
import { syncedListKeys } from '@/lib/synced-list';
import { partial } from '@/test/partial';

const asked =
  vi.fn<
    (options: {
      readonly query: { readonly since?: string };
    }) => Promise<{ data: BoardChangesResponseDto }>
  >();

vi.mock('@/lib/api', () => ({
  readBoardChanges: (options: Parameters<typeof asked>[0]) => asked(options),
}));

const task = (id: string, title = id) => ({
  rank: 'i',
  task: partial<TaskResponseDto>({ id, title }),
});

const answer = (
  position: string,
  whole: boolean,
  tasks: ReturnType<typeof task>[],
  removed: string[] = [],
) => ({ data: { whole, tasks, removed, position } });

const signal = () => new AbortController().signal;

const KEY = syncedListKeys.one('board', 'team_1');

describe('reading a board', () => {
  let client: QueryClient;

  const read = () => readBoard(client, 'team_1', signal());
  const sinces = () => asked.mock.calls.map(([options]) => options.query.since);

  beforeEach(() => {
    asked.mockReset();
    client = new QueryClient();
  });

  it('reads the whole board once, then only what changed', async () => {
    asked
      .mockResolvedValueOnce(answer('1', true, [task('a'), task('b')]))
      .mockResolvedValueOnce(answer('2', false, [task('b', 'new')], ['a']));

    await read();
    const tasks = await read();

    expect(sinces()).toEqual([undefined, '1']);
    expect(tasks).toEqual([{ id: 'b', title: 'new' }]);
  });

  it('does not put changes from an old position over newer records', async () => {
    asked.mockResolvedValueOnce(answer('1', true, [task('a', 'first')]));
    await read();

    let late: (value: { data: BoardChangesResponseDto }) => void = () => {};
    asked
      .mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
      .mockResolvedValueOnce(answer('3', false, [task('a', 'third')]))
      .mockResolvedValueOnce(answer('3', false, []));

    const slow = read();
    await read();
    late(answer('2', false, [task('a', 'second')]));

    expect(await slow).toEqual([{ id: 'a', title: 'third' }]);
    expect(sinces()).toEqual([undefined, '1', '1', '3']);
  });

  it('keeps the records when the answer comes after the read was cancelled', async () => {
    const cancelled = new AbortController();
    asked.mockImplementationOnce(async () => {
      cancelled.abort();
      return answer('1', true, [task('a')]);
    });

    await expect(readBoard(client, 'team_1', cancelled.signal)).rejects.toThrow(
      /abort/i,
    );
    expect(client.getQueryData(KEY)).toBeUndefined();
  });

  it.each([
    [404, false],
    [403, false],
    [500, true],
  ])('after status %i, still holds the records: %s', async (status, holds) => {
    asked.mockResolvedValueOnce(answer('1', true, [task('a')]));
    await read();
    asked.mockRejectedValueOnce(
      withSentRequest(
        { message: 'refused' },
        new Response(null, { status }),
        new Request('http://localhost/api/teams/team_1/board-changes'),
      ),
    );

    await expect(read()).rejects.toMatchObject({ message: 'refused' });
    expect(client.getQueryData(KEY) !== undefined).toBe(holds);
  });
});
