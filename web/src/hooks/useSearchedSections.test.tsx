import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { chatKeys } from '@/hooks/api/useChats';
import { useSearchedSections } from '@/hooks/useSearchedSections';
import type { ChatSummaryResponseDto } from '@/lib/api';
import { client as api } from '@/lib/api/client.gen';
import { partial } from '@/test/partial';

const TEAMS = [{ id: 'team_1', name: 'Platform' }];

let client = new QueryClient();
let asked: Request[] = [];

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const searchedFor = (request: Request): string | null =>
  new URL(request.url).searchParams.get('search');

describe('the searches of the palette', () => {
  beforeEach(() => {
    asked = [];
    api.setConfig({ baseUrl: `${window.location.origin}/api` });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        asked.push(request);
        return new Promise<Response>(() => {});
      }),
    );
  });

  afterEach(() => {
    api.setConfig({ baseUrl: '/api' });
    vi.unstubAllGlobals();
  });

  it('stops the requests of a search the person has typed past', async () => {
    const { rerender } = renderHook(
      ({ search }: { search: string }) =>
        useSearchedSections('acme', TEAMS, true, search),
      { wrapper, initialProps: { search: 'retr' } },
    );
    await waitFor(() => expect(asked).toHaveLength(4));

    rerender({ search: 'retries' });
    await waitFor(() => expect(asked).toHaveLength(8));

    const stale = asked.filter((each) => searchedFor(each) === 'retr');
    expect(stale).toHaveLength(4);
    expect(stale.every((each) => each.signal.aborted)).toBe(true);
    expect(
      asked
        .filter((each) => searchedFor(each) === 'retries')
        .some((each) => each.signal.aborted),
    ).toBe(false);
  });

  it('finds a saved chat before the server answers', () => {
    client.setQueryData(chatKeys.forTeam('team_1'), [
      partial<ChatSummaryResponseDto>({ id: 'chat_1', title: 'Retry policy' }),
      partial<ChatSummaryResponseDto>({ id: 'chat_2', title: 'Release' }),
    ]);

    const { result } = renderHook(
      () => useSearchedSections('acme', TEAMS, true, 'retry'),
      { wrapper },
    );

    expect(
      result.current.flatMap((section) =>
        section.targets.map((target) => target.label),
      ),
    ).toEqual(['Retry policy']);
  });
});
