import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { type Location, MemoryRouter } from 'react-router';

import App from '@/App';
import { Toaster } from '@/components/ui/toast';
import { failuresToasted } from '@/lib/failure-toasts';
import { OpenPage } from '@/stories/OpenPage';

type MockApplicationProps = {
  at: string | Partial<Location>;
};

export function MockApplication({ at }: MockApplicationProps) {
  const [client] = useState(
    () =>
      new QueryClient({
        mutationCache: failuresToasted({ debug: import.meta.env.DEV }),
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: false,
            retryDelay: 0,
            refetchOnWindowFocus: false,
          },
          mutations: { networkMode: 'always' },
        },
      }),
  );

  return (
    <QueryClientProvider client={client}>
      <Toaster>
        <MemoryRouter initialEntries={[at]}>
          <OpenPage />
          <App />
        </MemoryRouter>
      </Toaster>
    </QueryClientProvider>
  );
}
