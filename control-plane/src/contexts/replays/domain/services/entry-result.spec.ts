import { endOf, measuresOf } from '@replays/domain/replays.fake-spec';
import {
  type EntryFacts,
  resultOf,
} from '@replays/domain/services/entry-result';
import { FAILURE_BLAME } from '@replays/domain/services/failure-blame';
import {
  ChangeChecks,
  type StackStatus,
} from '@replays/domain/value-objects/change-checks.vo';
import { EntryJudging } from '@replays/domain/value-objects/entry-judging.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { RUN_FAILURE_CODES } from '@shared-kernel/domain/value-objects/run-failure-code';
import { describe, expect, it } from 'vitest';

const stack = (
  state: StackStatus['state'],
  more: Partial<StackStatus> = {},
): StackStatus => ({
  repository: 'api',
  state,
  skip: null,
  failedAt: [],
  spent: ModelSpent.of([], 0),
  ...more,
});

const CHECKED = { checks: true };

const UNCHECKED = { checks: false };

const completed = (more: Partial<EntryFacts> = {}): EntryFacts => ({
  unreplayableReason: null,
  notRun: false,
  end: endOf('completed'),
  measures: measuresOf(1),
  checks: ChangeChecks.of([stack('passed')]),
  judging: null,
  ...more,
});

const verdict = (claimResults: boolean[], passThreshold = 1) =>
  EntryJudging.judged(
    JudgeVerdict.of({
      claimResults,
      claims: claimResults.map((_, at) => `Claim ${at}.`),
      passThreshold,
      model: 'judge/model',
      reference: true,
      reasons: [
        {
          text: 'It drops a job.',
          steps: [4],
          hunks: ['api/q.ts#1'],
          claim: claimResults.length > 0 ? 0 : null,
        },
      ],
      guidance: null,
    }),
  );

const PASSES = verdict([]);

const JUDGED_REASON = {
  code: 'judged',
  detail: 'It drops a job.',
  steps: [4],
  hunks: ['api/q.ts#1'],
};

describe('whether a replayed task succeeded', () => {
  it('succeeds when its candidate’s own checks pass and the judge passes it on the reference question alone', () => {
    expect(resultOf(completed({ judging: PASSES }), CHECKED)).toEqual({
      succeeded: true,
      reasons: [JUDGED_REASON],
      concluded: true,
    });
  });

  it('fails when a check fails, naming what failed', () => {
    const result = resultOf(
      completed({
        checks: ChangeChecks.of([
          stack('failed', { failedAt: ['the whole change'] }),
        ]),
        judging: PASSES,
      }),
      CHECKED,
    );

    expect(result.succeeded).toBe(false);
    expect(result.reasons).toEqual([
      {
        code: 'check-failed',
        detail: 'the whole change',
        steps: [],
        hunks: [],
      },
      JUDGED_REASON,
    ]);
  });

  it('needs the judge to pass it too, where the candidate has a judge', () => {
    expect(
      resultOf(completed({ judging: verdict([true]) }), CHECKED).succeeded,
    ).toBe(true);
    expect(
      resultOf(completed({ judging: verdict([false]) }), CHECKED).succeeded,
    ).toBe(false);
  });

  it('passes when the share of claims met reaches the pass threshold', () => {
    expect(
      resultOf(completed({ judging: verdict([true, false], 0.5) }), CHECKED)
        .succeeded,
    ).toBe(true);
    expect(
      resultOf(completed({ judging: verdict([false, true]) }), CHECKED),
    ).toMatchObject({
      succeeded: false,
      reasons: [
        {
          code: 'judge-failed',
          detail: 'It drops a job.',
          steps: [4],
          hunks: ['api/q.ts#1'],
        },
      ],
    });
  });

  it('gives as reasons for a failure only those of the answers that failed it, never those of a claim met or that does not apply', () => {
    const judged = (reference: boolean) =>
      resultOf(
        completed({
          judging: EntryJudging.judged(
            JudgeVerdict.of({
              reference,
              claimResults: [true, false, false],
              inapplicable: [2],
              claims: ['Claim 0.', 'Claim 1.', 'Claim 2.'],
              passThreshold: 1,
              model: 'judge/model',
              reasons: [
                { text: 'Same plan.', steps: [5], hunks: [], claim: null },
                { text: 'Names the files.', steps: [5], hunks: [], claim: 0 },
                { text: 'No last line.', steps: [5], hunks: [], claim: 1 },
                { text: 'No tests here.', steps: [5], hunks: [], claim: 2 },
              ],
              guidance: null,
            }),
          ),
        }),
        CHECKED,
      ).reasons.map((each) => each.detail);

    expect(judged(true)).toEqual(['No last line.']);
    expect(judged(false)).toEqual(['Same plan.', 'No last line.']);
  });

  it('names the failed claim itself, never the reason of a met answer, for a failure whose failing answers gave no reason', () => {
    expect(
      resultOf(completed({ judging: verdict([true, false]) }), CHECKED).reasons,
    ).toEqual([
      { code: 'judge-failed', detail: 'Claim 1.', steps: [], hunks: [] },
    ]);
  });

  it('rests on the judge alone when the candidate checks nothing', () => {
    const unchecked = { checks: ChangeChecks.of([]) };

    expect(
      resultOf(completed({ ...unchecked, judging: verdict([true]) }), UNCHECKED)
        .succeeded,
    ).toBe(true);
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([stack('unchecked')]),
          judging: verdict([true]),
        }),
        UNCHECKED,
      ).succeeded,
    ).toBe(true);
    expect(
      resultOf(
        completed({ ...unchecked, judging: verdict([false]) }),
        UNCHECKED,
      ).succeeded,
    ).toBe(false);
  });

  it('goes unscored when its candidate checks changes and no stack of its change arrived at Spotlight, whatever the judge says', () => {
    const result = resultOf(
      completed({
        checks: ChangeChecks.of([]),
        judging: verdict([true]),
      }),
      CHECKED,
    );

    expect(result).toMatchObject({
      succeeded: null,
      concluded: true,
      reasons: [{ code: 'no-change-stack' }, { code: 'judged' }],
    });
  });

  it('goes unscored when it changed nothing for its candidate’s check to run on, recording what the judge said', () => {
    const result = resultOf(
      completed({
        checks: ChangeChecks.of([]),
        measures: measuresOf(1, 60_000, 10, 'USD', 0),
        judging: verdict([false]),
      }),
      CHECKED,
    );

    expect(result).toMatchObject({
      succeeded: false,
      reasons: [{ code: 'no-change' }, { code: 'judge-failed' }],
    });
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([]),
          measures: measuresOf(1, 60_000, 10, 'USD', 0),
          judging: PASSES,
        }),
        CHECKED,
      ),
    ).toMatchObject({
      succeeded: null,
      concluded: true,
      reasons: [{ code: 'no-change' }, { code: 'judged' }],
    });
  });

  it('goes unscored when its candidate checks changes but none of its stacks requested a check', () => {
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([stack('unchecked')]),
          judging: PASSES,
        }),
        CHECKED,
      ),
    ).toMatchObject({
      succeeded: null,
      concluded: true,
      reasons: [
        { code: 'check-skipped', detail: 'no-check-asked' },
        { code: 'judged' },
      ],
    });
  });

  it('waits for its usage to tell a missing stack from no change at all', () => {
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([]),
          measures: null,
          judging: PASSES,
        }),
        CHECKED,
      ).concluded,
    ).toBe(false);
  });

  it('is pending while checks or the judge are still to come, even once something failed', () => {
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([stack('checking')]),
          judging: PASSES,
        }),
        CHECKED,
      ),
    ).toMatchObject({ succeeded: null, concluded: false });
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([stack('failed')]),
          judging: EntryJudging.requested(),
        }),
        CHECKED,
      ),
    ).toMatchObject({ succeeded: null, concluded: false });
    expect(
      resultOf(completed({ checks: null, judging: PASSES }), CHECKED).concluded,
    ).toBe(false);
    expect(resultOf(completed(), CHECKED).concluded).toBe(false);
  });

  it('goes unscored, saying why, when nobody checked it or the judge could not judge it', () => {
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([
            stack('skipped', { skip: 'queue-timeout' }),
          ]),
          judging: PASSES,
        }),
        CHECKED,
      ),
    ).toEqual({
      succeeded: null,
      concluded: true,
      reasons: [
        {
          code: 'check-skipped',
          detail: 'queue-timeout',
          steps: [],
          hunks: [],
        },
        JUDGED_REASON,
      ],
    });
    expect(
      resultOf(
        completed({ judging: EntryJudging.failed('interrupted') }),
        CHECKED,
      ),
    ).toMatchObject({
      succeeded: null,
      concluded: true,
      reasons: [{ code: 'unjudged', detail: 'interrupted' }],
    });
  });

  it('leaves unscored a run whose checks no runner took, even when the judge failed it, so timeouts do not drop only the runs that might have succeeded', () => {
    for (const skip of ['queue-timeout', 'provision-failed']) {
      for (const judging of [PASSES, verdict([false])]) {
        expect(
          resultOf(
            completed({
              checks: ChangeChecks.of([stack('skipped', { skip })]),
              judging,
            }),
            CHECKED,
          ),
          skip,
        ).toMatchObject({
          succeeded: null,
          concluded: true,
          reasons: [
            { code: 'check-skipped', detail: skip },
            { code: judging === PASSES ? 'judged' : 'judge-failed' },
          ],
        });
      }
    }
  });

  it('still fails a run the judge failed when its checks were skipped for something about the change', () => {
    expect(
      resultOf(
        completed({
          checks: ChangeChecks.of([stack('skipped', { skip: 'setup-failed' })]),
          judging: verdict([false]),
        }),
        CHECKED,
      ),
    ).toMatchObject({ succeeded: false, concluded: true });
  });

  it('fails a run that failed on its own or asked a person', () => {
    for (const [end, code] of [
      [endOf('failed'), 'run-failed'],
      [endOf('completed', { asked: true }), 'asked-a-person'],
    ] as const) {
      expect(resultOf(completed({ end }), CHECKED)).toMatchObject({
        succeeded: false,
        concluded: true,
        reasons: [{ code }],
      });
    }
  });

  it('leaves unscored a run that failed for want of a runner rather than through the candidate', () => {
    for (const [failure, succeeded] of [
      ['exited', false],
      ['refused', false],
      [null, false],
      ['unprepared', null],
      ['unprovisioned', null],
      ['start-gate-unanswered', null],
      ['runner-lost', null],
      ['superseded', null],
    ] as const) {
      expect(
        resultOf(completed({ end: endOf('failed', { failure }) }), CHECKED),
        String(failure),
      ).toMatchObject({
        succeeded,
        concluded: true,
        reasons: [{ code: 'run-failed', detail: failure }],
      });
    }
  });

  it('blames an exhausted run on the candidate only when it hung past its time', () => {
    for (const [failure, succeeded] of [
      ['runner-lost', null],
      [null, null],
      ['timed-out', false],
    ] as const) {
      expect(
        resultOf(completed({ end: endOf('exhausted', { failure }) }), CHECKED),
        String(failure),
      ).toMatchObject({ succeeded, concluded: true });
    }
  });

  it('leaves unscored a run that its runner’s usage limit stopped, never blaming the candidate (R10-36)', () => {
    expect(
      resultOf(
        completed({ end: endOf('failed', { failure: 'usage-limited' }) }),
        CHECKED,
      ),
    ).toMatchObject({
      succeeded: null,
      concluded: true,
      reasons: [{ code: 'run-failed', detail: 'usage-limited' }],
    });
  });

  it('blames every way a run can fail on the candidate or on what ran it', () => {
    expect(Object.keys(FAILURE_BLAME).sort()).toEqual(
      [...RUN_FAILURE_CODES].sort(),
    );
  });

  it('leaves unscored a run its replay stopped, and one that could not be replayed or started, saying why', () => {
    expect(
      resultOf(
        completed({ end: endOf('completed', { stopped: true }) }),
        CHECKED,
      ),
    ).toMatchObject({
      succeeded: null,
      concluded: true,
      reasons: [{ code: 'run-stopped' }],
    });

    for (const reason of [
      'archive-gone',
      'candidate-unfit',
      'dispatch-failed',
      'unchecked',
    ] as const) {
      expect(
        resultOf(completed({ unreplayableReason: reason, end: null }), CHECKED),
      ).toMatchObject({
        succeeded: null,
        concluded: true,
        reasons: [{ code: 'unreplayable', detail: reason }],
      });
    }
  });

  it('leaves an entry that never ran unscored', () => {
    expect(
      resultOf(completed({ notRun: true, end: null }), CHECKED),
    ).toMatchObject({ succeeded: null, reasons: [{ code: 'not-run' }] });
  });
});
