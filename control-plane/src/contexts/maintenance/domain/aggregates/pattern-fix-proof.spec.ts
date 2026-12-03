import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternFixJudged } from '@maintenance/domain/events/pattern-fix-judged.event';
import type { FixProof } from '@maintenance/domain/services/fix-proof';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-02T10:00:00.000Z');
const PR = 'https://github.com/acme/api/pull/7';
const HEAD = 'abc1234';

const proofOf = (kind: FixProof['kind']): FixProof => ({
  kind,
  tally: null,
  checkedCommit: null,
  changesConfig: false,
});

const judgedEvents = (pattern: Pattern): PatternFixJudged[] =>
  pattern
    .pullEvents()
    .filter(
      (each): each is PatternFixJudged => each instanceof PatternFixJudged,
    );

describe('the verdict on a filed fix', () => {
  it('records a new verdict on the head of a pull request of its task', () => {
    const filed = aFiledPattern('p', AT);
    filed.pullEvents();

    const judged = filed.judged(PR, HEAD, proofOf('not-checked'), AT);

    expect(judged.fixProofs).toEqual([
      { pullRequest: PR, head: HEAD, proof: proofOf('not-checked'), at: AT },
    ]);
    expect(judgedEvents(judged)).toMatchObject([
      {
        fixedIn: filed.fixedIn,
        pullRequest: PR,
        head: HEAD,
        proof: { kind: 'not-checked' },
        before: null,
      },
    ]);
  });

  it('records nothing when the head and the verdict are the same, and the verdict before when they change', () => {
    const judged = aFiledPattern('p', AT).judged(
      PR,
      HEAD,
      proofOf('not-checked'),
      AT,
    );
    judged.pullEvents();

    expect(judged.judged(PR, HEAD, proofOf('not-checked'), AT)).toBe(judged);

    const pushed = judged.judged(PR, 'bcd2345', proofOf('not-checked'), AT);
    const proved = pushed.judged(PR, 'bcd2345', proofOf('proved'), AT);

    expect(proved.fixProofs).toHaveLength(1);
    expect(judgedEvents(proved).map((each) => each.before)).toEqual([
      'not-checked',
      'not-checked',
    ]);
  });

  it('judges only a filed fix, and keeps the verdict once it merged but not once it waits for the team again', () => {
    const judged = aFiledPattern('p', AT).judged(
      PR,
      HEAD,
      proofOf('missed'),
      AT,
    );
    const merged = judged.followed([{ merged: true, closed: true }], AT);

    expect(merged.state).toBe('fixing');
    expect(merged.fixProofs).toHaveLength(1);
    expect(merged.judged(PR, 'bcd2345', proofOf('proved'), AT)).toBe(merged);
    expect(
      judged.followed([{ merged: false, closed: true }], AT).fixProofs,
    ).toEqual([]);
  });

  it('is not rehydrated with a verdict while no task fixes it', () => {
    const judged = aFiledPattern('p', AT).judged(
      PR,
      HEAD,
      proofOf('proved'),
      AT,
    );
    const fields = {
      id: judged.id,
      workspaceId: judged.workspaceId,
      teamId: judged.teamId,
      lineId: judged.lineId,
      key: judged.key,
      summary: judged.summary,
      type: judged.type,
      evidence: judged.evidence,
      state: judged.state,
      route: judged.route,
      surfacedAt: judged.surfacedAt,
      fixingSince: judged.fixingSince,
      searchClaimedAt: judged.searchClaimedAt,
      searchEnd: judged.searchEnd,
      searchRefusal: judged.searchRefusal,
      configFix: judged.configFix,
      fixProofs: judged.fixProofs,
      fixRevert: judged.fixRevert,
      searchFix: judged.searchFix,
      dismissal: judged.dismissal,
      history: judged.history,
      version: judged.version,
    };

    expect(Pattern.rehydrate(fields).fixProofs).toHaveLength(1);
    expect(() =>
      Pattern.rehydrate({ ...fields, state: 'surfaced', route: null }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...fields,
        fixProofs: [...fields.fixProofs, ...fields.fixProofs],
      }),
    ).toThrow(InconsistentStateError);
  });
});
