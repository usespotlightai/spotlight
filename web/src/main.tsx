import { reactErrorHandler } from '@sentry/react';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';

import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { storedTheme } from '@/hooks/useTheme';
import { checkAnswers } from '@/lib/api-client';
import { client } from '@/lib/api/client.gen';
import { keepCacheLimited } from '@/lib/cache-limit';
import { desktopApp, frameWindow } from '@/lib/desktop';
import { forgetUnusedDeviceFiles } from '@/lib/device-files';
import {
  startErrorReporting,
  withGatewayErrorReported,
} from '@/lib/error-reporting';
import { failuresToasted } from '@/lib/failure-toasts';
import { refuseStrayFileDrops } from '@/lib/file-drops';
import { setFresh, STALE_MS } from '@/lib/live';
import { LIVE_SEQUENCES_KEY } from '@/lib/live-sequences';
import { persistOptions, storedJournals } from '@/lib/query-cache';
import { retryQuery } from '@/lib/query-retry';
import { withSentRequest } from '@/lib/request-failure';
import { returnToSavedVersion } from '@/lib/saved-version';
import { keepAppShell } from '@/lib/service-worker';
import { reloadOnStaleBuild } from '@/lib/stale-build';

import App from './App.tsx';
import { keepRecentJournals } from './lib/journal-memory.ts';

import './index.css';
import { preloadEveryPage, preloadVisiblePages } from './visible-pages.ts';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element #root not found');
}

reloadOnStaleBuild();
refuseStrayFileDrops();
frameWindow();
desktopApp()?.setTheme?.(storedTheme());

checkAnswers(client);
client.interceptors.error.use(withSentRequest);
client.interceptors.error.use(withGatewayErrorReported);

const queryClient = new QueryClient({
  mutationCache: failuresToasted({ debug: import.meta.env.DEV }),
  defaultOptions: {
    queries: {
      staleTime: STALE_MS,
      gcTime: Number.POSITIVE_INFINITY,
      retry: retryQuery,
    },
    // Without a network an action fails at once. A paused one would be sent much later, or lost with the tab.
    mutations: { networkMode: 'always' },
  },
});
keepRecentJournals(queryClient);
keepCacheLimited(queryClient);

const render = () =>
  createRoot(root, {
    onUncaughtError: reactErrorHandler(),
    onRecoverableError: reactErrorHandler(),
  }).render(
    <StrictMode>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={persistOptions(import.meta.env.VITE_API_SHAPE)}
        onSuccess={() =>
          setFresh(queryClient.getQueryData(LIVE_SEQUENCES_KEY) !== undefined)
        }
      >
        <Toaster>
          <TooltipProvider>
            <BrowserRouter>
              <App />
            </BrowserRouter>
          </TooltipProvider>
        </Toaster>
      </PersistQueryClientProvider>
    </StrictMode>,
  );

const REPORTING_WAIT_MS = 1000;
const PAGE_WAIT_MS = 300;

const atMost = (work: Promise<unknown>, ms: number) =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, ms))]);

void Promise.all([
  atMost(
    startErrorReporting().catch(() => undefined),
    REPORTING_WAIT_MS,
  ),
  atMost(preloadVisiblePages(window.location.pathname), PAGE_WAIT_MS),
]).finally(() => {
  render();
  preloadEveryPage();
  void storedJournals.prune();
  void forgetUnusedDeviceFiles();
  if (import.meta.env.PROD) {
    keepAppShell();
    void returnToSavedVersion();
  }
});
