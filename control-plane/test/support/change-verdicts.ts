import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { INestApplication } from '@nestjs/common';

// The before/after verdict on a pattern's merged search change came back inconclusive, as the follow-through sweep records it at the window end.
export const changeJudgedInconclusive = async (
  app: INestApplication,
  patternId: string,
  at: Date,
): Promise<void> => {
  const patterns = app.get<PatternRepository>(PATTERNS);
  const pattern = await patterns.find(PatternId.of(patternId));

  if (!pattern) {
    throw new Error(`pattern ${patternId} is gone`);
  }

  await patterns.save(
    pattern.changeJudged({
      kind: 'inconclusive',
      confidence: 'low',
      before: { count: 7, runs: 12 },
      after: { count: 15, runs: 24 },
      pValue: 0.4,
      at,
    }),
  );
};
