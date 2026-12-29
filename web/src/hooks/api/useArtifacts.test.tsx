import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useArtifactText } from '@/hooks/api/useArtifactContent';
import { useArtifact, useArtifacts } from '@/hooks/api/useArtifacts';
import type { ArtifactResponseDto } from '@/lib/api';

const listArtifacts = vi.fn<(options: unknown) => unknown>();
const readArtifact = vi.fn<(options: unknown) => unknown>();
const linkArtifactContent = vi.fn<(options: unknown) => unknown>();
const send = vi.fn<typeof fetch>();

vi.mock('@/lib/api', () => ({
  listArtifacts: (options: unknown) => listArtifacts(options),
  readArtifact: (options: unknown) => readArtifact(options),
  linkArtifactContent: (options: unknown) => linkArtifactContent(options),
}));
vi.mock('@/lib/send', () => ({
  send: (...request: Parameters<typeof fetch>) => send(...request),
}));

const REPORT: ArtifactResponseDto = {
  id: 'artifact_1',
  title: 'Flaky tests',
  agentId: 'juno',
  sharedWithTeam: true,
  versions: [
    {
      number: 1,
      format: 'markdown',
      fileName: 'report.md',
      size: 100,
      runId: 'run_1',
      publishedAt: '2026-12-01T09:00:00.000Z',
    },
  ],
};

const wrapped = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return {
    client,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
};

beforeEach(() => vi.resetAllMocks());

describe('useArtifacts', () => {
  it('reads what an agent published', async () => {
    listArtifacts.mockResolvedValue({ data: [REPORT] });
    const { result } = renderHook(
      () => useArtifacts('team', { agent: 'juno' }),
      { wrapper: wrapped().wrapper },
    );

    await waitFor(() => expect(result.current.data).toEqual([REPORT]));
    expect(listArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { teamId: 'team' },
        query: { agent: 'juno' },
      }),
    );
  });
});

describe('useArtifact', () => {
  it('answers null for one that is gone, and does not fail', async () => {
    readArtifact.mockRejectedValue({ statusCode: 404 });
    const { result } = renderHook(() => useArtifact('team', 'gone', REPORT), {
      wrapper: wrapped().wrapper,
    });

    expect(result.current.data).toEqual(REPORT);
    await waitFor(() => expect(result.current.data).toBeNull());
    expect(result.current.isError).toBe(false);
  });
});

describe('useArtifactText', () => {
  it('reads the text of a version, and keeps it out of the stored cache', async () => {
    linkArtifactContent.mockResolvedValue({
      data: { url: '/api/artifact-content/signed' },
    });
    send.mockResolvedValue(new Response('# Report'));
    const { client, wrapper } = wrapped();
    const { result } = renderHook(
      () =>
        useArtifactText({
          teamId: 'team',
          artifactId: REPORT.id,
          version: 2,
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.data).toBe('# Report'));
    expect(send).toHaveBeenCalledWith(
      '/api/artifact-content/signed',
      expect.objectContaining({ credentials: 'omit' }),
    );
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.meta),
    ).toEqual([{ persist: false }]);
  });
});
