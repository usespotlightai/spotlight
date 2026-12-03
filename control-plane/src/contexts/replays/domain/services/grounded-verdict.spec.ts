import {
  type ClaimVerdict,
  groundedVerdict,
  type ReferenceVerdict,
} from '@replays/domain/services/grounded-verdict';
import { JudgeEvidence } from '@replays/domain/services/judge-evidence';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { describe, expect, it } from 'vitest';

const EVIDENCE = JudgeEvidence.of({
  title: 'Retry uploads',
  description: null,
  steps: [
    {
      index: 2,
      kind: 'message',
      tool: null,
      text: 'Retrying.',
      input: null,
      output: null,
    },
  ],
  hunks: [
    {
      id: 'api/up.ts#1',
      path: 'api/up.ts',
      header: '@@ -1 +1 @@',
      lines: ['+retry()'],
    },
  ],
});

const THREE_CLAIMS = JudgeCriteria.of({
  claims: ['It retries.', 'It logs.', 'It tests.'],
});

const grounded = { text: 'It retries.', steps: [2], hunks: [] };

const ungrounded = { text: 'It tests.', steps: [99], hunks: [] };

const reference = (met: boolean, reasons = [grounded]): ReferenceVerdict => ({
  met,
  reasons,
});

const claim = (
  index: number,
  met: boolean,
  reasons = [grounded],
): ClaimVerdict => ({ index, applies: true, met, reasons });

describe('groundedVerdict', () => {
  it('keeps the reference answer and each claim’s result in claim order, naming the claim on its reasons', () => {
    const verdict = groundedVerdict(
      THREE_CLAIMS.claims,
      {
        reference: reference(true),
        claims: [claim(2, true), claim(0, true), claim(1, false)],
      },
      EVIDENCE,
    );

    expect(verdict).toMatchObject({
      grounded: true,
      reference: true,
      claimResults: [true, false, true],
    });
    expect(
      verdict.grounded && verdict.reasons.map((each) => each.claim),
    ).toEqual([null, 0, 1, 2]);
  });

  it('names the claims the judge found do not apply, and counts none of them met', () => {
    expect(
      groundedVerdict(
        THREE_CLAIMS.claims,
        {
          reference: reference(true),
          claims: [
            claim(0, true),
            { ...claim(1, true), applies: false },
            claim(2, false),
          ],
        },
        EVIDENCE,
      ),
    ).toMatchObject({
      grounded: true,
      claimResults: [true, false, false],
      inapplicable: [1],
    });
  });

  it('judges the reference question alone when the station adds no claims', () => {
    expect(
      groundedVerdict(
        [],
        { reference: reference(false), claims: [] },
        EVIDENCE,
      ),
    ).toMatchObject({ grounded: true, reference: false, claimResults: [] });
  });

  it('is unreadable when the reference answer or a claim is missing, repeated, unnumbered, or given no reason or too many', () => {
    for (const verdict of [
      { reference: reference(true, []), claims: [claim(0, true)] },
      { reference: reference(true), claims: [claim(0, true), claim(1, true)] },
      {
        reference: reference(true),
        claims: [claim(0, true), claim(0, true), claim(1, true)],
      },
      {
        reference: reference(true),
        claims: [claim(0, true), claim(1, true), claim(3, true)],
      },
      {
        reference: reference(true),
        claims: [claim(0, true), claim(1, true), claim(2, true, [])],
      },
      {
        reference: reference(true, [grounded, grounded, grounded, grounded]),
        claims: [claim(0, true), claim(1, true), claim(2, true)],
      },
    ]) {
      expect(groundedVerdict(THREE_CLAIMS.claims, verdict, EVIDENCE)).toEqual({
        grounded: false,
        failure: 'unreadable',
      });
    }
  });

  it('is ungrounded when the reference answer or any one claim rests mostly on what the run does not show', () => {
    expect(
      groundedVerdict(
        THREE_CLAIMS.claims,
        {
          reference: reference(true),
          claims: [
            claim(0, true),
            claim(1, true, [grounded, ungrounded, ungrounded]),
            claim(2, true),
          ],
        },
        EVIDENCE,
      ),
    ).toEqual({ grounded: false, failure: 'ungrounded' });
    expect(
      groundedVerdict(
        [],
        { reference: reference(true, [ungrounded]), claims: [] },
        EVIDENCE,
      ),
    ).toEqual({ grounded: false, failure: 'ungrounded' });
  });
});
