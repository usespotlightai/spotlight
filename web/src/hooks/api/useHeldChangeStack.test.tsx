import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAnswerStackQuestion } from '@/hooks/api/useAnswerStackQuestion';
import { useHeldChangeStack } from '@/hooks/api/useHeldChangeStack';
import {
  answerStackQuestion,
  readChangeStack,
  type QuestionAnswerResponseDto,
} from '@/lib/api';
import { answeredIn, type ChangeStack } from '@/lib/change-stack';
import { CHECKOUT } from '@/test/fixtures/change-stack-cases';
import { partial } from '@/test/partial';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  answerStackQuestion: vi.fn(),
  readChangeStack: vi.fn(),
}));

const ANSWER: QuestionAnswerResponseDto = {
  questionId: 'c1.l4.q1',
  reply: 'Only the owner',
  grading: 'pending',
  verdict: null,
  feedback: null,
  expected: 'An owner or an admin.',
  outdated: false,
};

const GRADED: QuestionAnswerResponseDto = {
  ...ANSWER,
  grading: 'graded',
  verdict: 'partly-right',
};

const answerIn = (stack: ChangeStack | null | undefined) =>
  stack?.cohorts[0]?.layers[3]?.questions[0]?.answered;

const renderHeld = (held: ChangeStack) => {
  const client = new QueryClient();

  return renderHook(
    () => ({
      stack: useHeldChangeStack('team_1', held),
      answer: useAnswerStackQuestion(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(answerStackQuestion).mockResolvedValue(
    partial<Awaited<ReturnType<typeof answerStackQuestion>>>({ data: ANSWER }),
  );
  vi.mocked(readChangeStack).mockResolvedValue(
    partial<Awaited<ReturnType<typeof readChangeStack>>>({
      data: answeredIn({ stacks: [CHECKOUT] }, CHECKOUT.id, GRADED).stacks[0],
    }),
  );
});

afterEach(() => vi.useRealTimers());

describe('useHeldChangeStack', () => {
  it('asks for nothing while there is nothing to wait for', () => {
    const { result } = renderHeld(CHECKOUT);

    expect(result.current.stack).toBe(CHECKOUT);
    expect(readChangeStack).not.toHaveBeenCalled();
  });

  it('shows an answer given on the stack, and its grade once the run has it', async () => {
    const { result } = renderHeld(CHECKOUT);

    act(() =>
      result.current.answer.mutate({
        teamId: 'team_1',
        stackId: CHECKOUT.id,
        questionId: ANSWER.questionId,
        asked: 'Who calls this now?',
        reply: ANSWER.reply,
      }),
    );
    await waitFor(() =>
      expect(answerIn(result.current.stack)?.grading).toBe('pending'),
    );

    await act(() => vi.advanceTimersByTimeAsync(5_000));

    await waitFor(() =>
      expect(answerIn(result.current.stack)?.verdict).toBe('partly-right'),
    );
  });
});
