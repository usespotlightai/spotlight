import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useInboxNotifier } from '@/hooks/useInboxNotifier';

const NOTIFICATION = {
  id: 'task_1:0',
  kind: 'task',
  title: 'Which database?',
  body: null,
  path: '/w/acme/inbox/task_1%3A0',
  at: '2026-11-08T09:00:00.000Z',
} as const;

const shown = vi.fn();

const notified = (endpoint: string | null) => {
  const client = new QueryClient();
  client.setQueryData(['push-key'], 'key');
  client.setQueryData(['browser-push'], { permission: 'granted', endpoint });
  const { result } = renderHook(() => useInboxNotifier(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    ),
  });

  result.current(NOTIFICATION);
};

describe('useInboxNotifier', () => {
  beforeEach(() => {
    shown.mockClear();
    vi.stubGlobal(
      'Notification',
      Object.assign(
        function (this: object, title: string) {
          shown(title);
        },
        { permission: 'granted' },
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  const withoutKey = async (endpoint: string | null) => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(['browser-push'], { permission: 'granted', endpoint });
    const { result } = renderHook(() => useInboxNotifier(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <MemoryRouter>{children}</MemoryRouter>
        </QueryClientProvider>
      ),
    });

    await waitFor(() =>
      expect(client.getQueryState(['push-key'])?.status).toBe('error'),
    );
    result.current(NOTIFICATION);
  };

  it('shows the item in the tab when the push key cannot load', async () => {
    await withoutKey(null);

    expect(shown).toHaveBeenCalledWith('Which database?');
  });

  it('leaves the item to Web Push when this browser has it, also when the push key cannot load', async () => {
    await withoutKey('https://push.example/abc');

    expect(shown).not.toHaveBeenCalled();
  });

  it('shows the item in the tab when this browser has no Web Push', () => {
    notified(null);

    expect(shown).toHaveBeenCalledWith('Which database?');
  });

  describe('with Web Push', () => {
    beforeEach(() => {
      vi.stubGlobal('PushManager', class {});
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {},
      });
    });

    it('shows nothing once the person turned notifications off', () => {
      notified(null);

      expect(shown).not.toHaveBeenCalled();
    });

    it('leaves the item to Web Push when it is on', () => {
      notified('https://push.example/abc');

      expect(shown).not.toHaveBeenCalled();
    });
  });
});
