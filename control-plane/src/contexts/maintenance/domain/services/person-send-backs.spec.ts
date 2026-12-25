import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { sentBackByPersonOf } from '@maintenance/domain/services/person-send-backs';
import {
  type CorrectionClassification,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const named = (concerns: 'change' | 'base-conflict') =>
  patternClassification({
    key: concerns,
    summary: 'What the correction names.',
    type: 'station',
    concerns,
  });

const of = (
  run: string,
  source: CorrectionSource,
  over: {
    faultsItsRun?: boolean;
    classification?: CorrectionClassification;
  } = {},
): Pick<
  Correction,
  'runId' | 'source' | 'faultsItsRun' | 'classification'
> => ({
  runId: RunId.of(run),
  source,
  faultsItsRun: true,
  classification: null,
  ...over,
});

describe('sentBackByPersonOf (R11-P1-76)', () => {
  it('names the runs that a person’s correction faults for their own change, each once', () => {
    expect([
      ...sentBackByPersonOf([
        of('sent', 'sent-back'),
        of('sent', 'review-comment', { classification: named('change') }),
        of('held', 'held'),
        of('reviewed', 'agent-review'),
        of('stopped', 'sent-back', { faultsItsRun: false }),
        of('conflicted', 'sent-back', {
          classification: named('base-conflict'),
        }),
      ]),
    ]).toEqual(['sent', 'held']);
  });
});
