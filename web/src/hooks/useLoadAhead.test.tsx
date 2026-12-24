import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { taskKeys } from '@/hooks/api/taskQueries';
import { chatKeys } from '@/hooks/api/useChats';
import {
  LOAD_AHEAD_AFTER_MS,
  LOAD_AHEAD_EVERY_MS,
  useLoadAhead,
} from '@/hooks/useLoadAhead';
import { client as api } from '@/lib/api/client.gen';
import { setFresh } from '@/lib/live';
import { withSentRequest } from '@/lib/request-failure';

const TEAMS = [{ id: 'team_0' }, { id: 'team_1' }];
const EMPTY = {
  whole: true,
  removed: [],
  position: '1',
  next: null,
  items: [],
  tasks: [],
};
const CHAT = {
  kind: 'chat',
  id: 'chat_1',
  teamId: 'team_1',
  title: 'Plan the release',
  progress: null,
  waiting: null,
  openProposals: 0,
  askedAt: '2026-12-24T00:00:00.000Z',
};

let asked: string[] = [];
let client = new QueryClient();

const answerTo = (path: string): unknown => {
  if (path.endsWith('/inbox/changes')) {
    return {
      ...EMPTY,
      items: [{ subject: 'chat:chat_1', at: CHAT.askedAt, entry: CHAT }],
    };
  }

  if (path.endsWith('/chats/chat_1')) {
    return { id: 'chat_1', title: CHAT.title, runId: null, messages: [] };
  }

  return path.endsWith('changes') ? EMPTY : [];
};

const started = () =>
  renderHook(() => useLoadAhead('acme', TEAMS), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });

const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('loading pages ahead in the background', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setFresh(true);
    asked = [];
    client = new QueryClient();
    api.setConfig({ baseUrl: `${window.location.origin}/api` });
    api.interceptors.error.use(withSentRequest);
    vi.stubGlobal('fetch', async (request: Request) => {
      const { pathname } = new URL(request.url);

      asked.push(pathname);
      if (pathname.includes('/teams/team_0/')) {
        return Response.json({ message: 'Not yours' }, { status: 403 });
      }
      return Response.json(answerTo(pathname));
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    setFresh(false);
    api.setConfig({ baseUrl: '/api' });
    api.interceptors.error.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('loads what the inbox shows without a page that opens it, and asks nothing more while nothing changes', async () => {
    started();
    expect(asked).toEqual([]);

    await after(LOAD_AHEAD_AFTER_MS + 1_000);
    expect(client.getQueryData(chatKeys.one('chat_1'))).toMatchObject({
      title: 'Plan the release',
    });

    asked = [];
    await after(LOAD_AHEAD_EVERY_MS + 1_000);
    expect(asked.filter((path) => !path.includes('team_0'))).toEqual([]);
  });

  it('waits while the browser is offline or the tab is hidden', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    started();

    await after(LOAD_AHEAD_AFTER_MS + 1_000);
    expect(asked).toEqual([]);

    online.mockReturnValue(true);
    const tab = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    await after(LOAD_AHEAD_EVERY_MS);
    expect(asked).toEqual([]);

    tab.mockReturnValue('visible');
    await after(LOAD_AHEAD_EVERY_MS);
    expect(asked).not.toEqual([]);
  });

  it('loads the other teams when the server refuses one', async () => {
    started();

    await after(LOAD_AHEAD_AFTER_MS + 1_000);

    expect(client.getQueryData(taskKeys.forTeam('team_1'))).toEqual([]);
    expect(client.getQueryState(taskKeys.forTeam('team_0'))).toBeUndefined();
  });

  it('stops when the workspace closes', async () => {
    const { unmount } = started();

    unmount();
    await after(LOAD_AHEAD_AFTER_MS + LOAD_AHEAD_EVERY_MS);

    expect(asked).toEqual([]);
  });
});
