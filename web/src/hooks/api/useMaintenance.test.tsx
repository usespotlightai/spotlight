import {
  QueryClient,
  QueryClientProvider,
  type UseMutationResult,
} from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  useDecidePattern,
  usePattern,
  useRetractCorrection,
  useTaskCorrections,
  useUnlinkPattern,
} from '@/hooks/api/useMaintenance';

const REFUSAL =
  'Only members of the team and workspace admins can change what it learned.';

// The person was taken off the team after the page was read: the server says so at the next read, and refuses every change.
const server = vi.hoisted(() => ({ mayChange: true }));

const refuses = async () => ({ error: { message: REFUSAL } });

vi.mock('@/lib/api', () => ({
  readPattern: async () => ({ data: { mayChange: server.mayChange } }),
  listTaskCorrections: async () => ({
    data: [{ id: 'corr_1', mayChange: server.mayChange }],
  }),
  filePattern: () => refuses(),
  dismissPattern: () => refuses(),
  unlinkPattern: () => refuses(),
  retractCorrection: () => refuses(),
  restoreCorrection: () => refuses(),
}));

const refusedAfter = async <Input,>(
  useChange: () => UseMutationResult<unknown, Error, Input>,
  input: Input,
) => {
  server.mayChange = true;
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => ({
      pattern: usePattern('team_1', 'pattern_1').data?.mayChange,
      correction: useTaskCorrections('team_1', 'task_1').data?.[0]?.mayChange,
      change: useChange(),
    }),
    { wrapper },
  );

  await waitFor(() =>
    expect(result.current).toMatchObject({ pattern: true, correction: true }),
  );
  server.mayChange = false;
  act(() => result.current.change.mutate(input));
  await waitFor(() =>
    expect(result.current).toMatchObject({ pattern: false, correction: false }),
  );

  return result.current.change.error?.message;
};

const PATTERN = { slug: 'acme', teamId: 'team_1', patternId: 'pattern_1' };
const CORRECTION = {
  teamId: 'team_1',
  taskId: 'task_1',
  correctionId: 'corr_1',
};

describe('a change refused on a page older than the refusal', () => {
  it.each(['file', 'dismiss'] as const)(
    'reads the pattern anew when it may not %s it, and keeps the reason',
    async (decision) => {
      expect(
        await refusedAfter(useDecidePattern, { ...PATTERN, decision }),
      ).toBe(REFUSAL);
    },
  );

  it('reads the pattern anew when it may not unlink it', async () => {
    expect(await refusedAfter(useUnlinkPattern, PATTERN)).toBe(REFUSAL);
  });

  it.each([true, false])(
    'reads the corrections anew when it may not change one (retracted: %s)',
    async (retracted) => {
      expect(
        await refusedAfter(useRetractCorrection, { ...CORRECTION, retracted }),
      ).toBe(REFUSAL);
    },
  );
});
