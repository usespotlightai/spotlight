import {
  conclusionOf,
  fixProofOf,
  fixProofReport,
  sameFixProof,
} from '@maintenance/domain/services/fix-proof';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  type CheckOutcome,
  HistoryCheck,
} from '@maintenance/domain/value-objects/history-check';
import { describe, expect, it } from 'vitest';

const HEAD = '3f9c2a1b7d4e5f60718293a4b5c6d7e8f9012345';
const OTHER = '0123456789abcdef0123456789abcdef01234567';

const checkOf = (
  outcomes: readonly CheckOutcome[],
  commits = [{ repository: 'acme/api', commit: HEAD }],
): HistoryCheck =>
  HistoryCheck.of({
    command: 'npm run lint',
    at: new Date('2026-12-02T10:00:00.000Z'),
    results: outcomes.map((outcome, at) => ({
      correctionId: CorrectionId.of(`corr_${at}`),
      outcome,
      paths: [],
      pathsOmitted: 0,
    })),
    commits,
  });

const onHead = (
  check: HistoryCheck | null,
  changesConfig = false,
): ReturnType<typeof fixProofOf> =>
  fixProofOf({
    source: 'corrections',
    check,
    repository: 'Acme/API',
    head: HEAD,
    changesConfig,
  });

describe('the verdict on the head of a maintenance fix', () => {
  it('passes only a check on the head that caught a correction and missed none', () => {
    const proof = onHead(checkOf(['caught', 'not-checkable']));

    expect(proof).toMatchObject({ kind: 'proved', checkedCommit: HEAD });
    expect(conclusionOf(proof.kind)).toBe('success');
  });

  it('fails a check on the head that missed a correction, even when it caught others', () => {
    const proof = onHead(checkOf(['caught', 'missed']));

    expect(proof.kind).toBe('missed');
    expect(conclusionOf(proof.kind)).toBe('failure');
  });

  it('fails a check on the head that flags the corrected code too', () => {
    expect(onHead(checkOf(['caught', 'too-wide'])).kind).toBe('too-wide');
  });

  it('never passes a check that could check nothing', () => {
    const proof = onHead(checkOf(['not-checkable']));

    expect(proof.kind).toBe('nothing-checkable');
    expect(conclusionOf(proof.kind)).toBe('neutral');
    expect(fixProofReport(proof, HEAD).summary).toContain(
      'This does not show that the fix works',
    );
  });

  it('fails a head that no check ran on: none at all, another commit, or uncommitted changes', () => {
    expect(onHead(null)).toMatchObject({
      kind: 'not-checked',
      checkedCommit: null,
    });
    expect(
      onHead(checkOf(['caught'], [{ repository: 'acme/api', commit: OTHER }])),
    ).toMatchObject({ kind: 'not-checked', checkedCommit: OTHER });
    expect(onHead(checkOf(['caught'], []))).toMatchObject({
      kind: 'not-checked',
      checkedCommit: null,
    });
    expect(
      fixProofReport(
        onHead(
          checkOf(['caught'], [{ repository: 'acme/api', commit: OTHER }]),
        ),
        HEAD,
      ).summary,
    ).toContain('ran on 0123456, not on 3f9c2a1');
    expect(conclusionOf('not-checked')).toBe('failure');
  });

  it('says that a usage pattern is shown by its detector after the merge, never as a pass before it', () => {
    const settles = fixProofOf({
      source: 'usage',
      check: null,
      repository: 'acme/api',
      head: HEAD,
      changesConfig: false,
    });
    const applies = fixProofOf({
      source: 'usage',
      check: null,
      repository: 'acme/api',
      head: HEAD,
      changesConfig: true,
    });

    expect(settles.kind).toBe('after-settling');
    expect(applies.kind).toBe('after-config-apply');
    expect(conclusionOf(settles.kind)).toBe('neutral');
    expect(conclusionOf(applies.kind)).toBe('neutral');
    expect(fixProofReport(settles, HEAD).summary).toContain(
      'nothing can replay it before the merge',
    );
  });

  it('adds that a change of the station config reaches the runs only once it is applied', () => {
    const report = fixProofReport(onHead(checkOf(['caught']), true), HEAD);

    expect(report.title).toBe(
      'The History check catches the pattern on this commit',
    );
    expect(report.summary).toContain('once a person applies the Terraform');
  });

  it('tells verdicts apart by kind, tally and commit', () => {
    const proved = onHead(checkOf(['caught']));

    expect(sameFixProof(proved, onHead(checkOf(['caught'])))).toBe(true);
    expect(sameFixProof(proved, onHead(checkOf(['caught', 'caught'])))).toBe(
      false,
    );
    expect(sameFixProof(proved, onHead(null))).toBe(false);
  });

  it('reads a stored verdict as the same whatever order its tally came back in', () => {
    const proved = onHead(checkOf(['caught']));
    const tally = proved.tally;

    expect(tally).not.toBeNull();
    expect(
      sameFixProof(proved, {
        ...proved,
        tally: tally && {
          notCheckable: tally.notCheckable,
          tooWide: tally.tooWide,
          missed: tally.missed,
          caught: tally.caught,
        },
      }),
    ).toBe(true);
  });
});
