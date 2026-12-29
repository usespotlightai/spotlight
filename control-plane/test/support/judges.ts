import type { SideBySideJudgeSessionsPort } from '@replays/application/ports/side-by-side-judge-sessions.port';
import type { Verdict } from '@replays/domain/services/grounded-verdict';

interface Cited {
  readonly steps: readonly number[];
  readonly hunks: readonly string[];
}

export const scoredVerdict = (
  score: number,
  claims: readonly string[],
  text: string,
  cited: Cited,
): Verdict => {
  const reasons = [{ text, steps: [...cited.steps], hunks: [...cited.hunks] }];

  return {
    reference: { met: score >= 2, reasons },
    claims: claims.map((_, index) => ({
      index,
      applies: true,
      met: index < score - 1,
      reasons,
    })),
  };
};

export const tiedPairJudge: SideBySideJudgeSessionsPort = {
  roundOf: () => null,
  withdraw: async () => true,
  judgePair: async (request) => ({
    status: 'judged' as const,
    model: 'stub/pair-judge',
    verdict: {
      preferred: 'tie' as const,
      reasons: [
        {
          text: 'Both drain the queue.',
          hunks: [request.a.hunks[0]?.id ?? '', request.b.hunks[0]?.id ?? ''],
        },
      ],
    },
  }),
};
