import {
  draftsChange,
  type FailedAcceptedRun,
  judgeDraftOf,
} from '@replays/domain/services/judge-draft';
import type { ClaimMiss } from '@replays/domain/services/replay-calibration';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const day = (n: number): Date => new Date(Date.UTC(2026, 11, n));

// qa-tidepool's API station: the judge passed sent-back runs a maintenance pattern of 10 corrections names.
const SPEC = {
  id: 'pat_spec',
  key: 'api-spec-not-updated',
  summary:
    'The agent skipped updating the hand-written API spec file (openapi.yaml) for the changed endpoints.',
  surfaced: true,
  corrections: ['task_1', 'task_2', 'task_3', 'task_9'].map((taskId) => ({
    taskId,
    at: day(10),
  })),
};

const STYLE = {
  id: 'pat_style',
  key: 'style-nits',
  summary: 'The agent left lint warnings in the change.',
  surfaced: true,
  corrections: [{ taskId: 'task_1', at: day(10) }],
};

const CLAIMS = [
  'The change does what the task asks.',
  'The note says how the team will know when it fails.',
];

const passed = (...tasks: string[]) =>
  tasks.map((taskId, at) => ({ run: RunId.of(`run_${at}`), taskId }));

const NO_MISSES: readonly ClaimMiss[] = [];

const failing =
  (runs: readonly FailedAcceptedRun[]) =>
  (claim: string): readonly FailedAcceptedRun[] =>
    claim === CLAIMS[1] ? runs : [];

describe('a judge draft while replays do not track live runs (R11-P2-93, R11-P2-97)', () => {
  it('names the sent-back runs the judge passed, the pattern that corrected most of them, and a claim for it', () => {
    const draft = judgeDraftOf({
      shortfalls: ['sent-back'],
      claims: CLAIMS,
      themes: [STYLE, SPEC],
      passed: passed('task_1', 'task_2', 'task_3', 'task_4'),
      missed: NO_MISSES,
      failingOf: failing([]),
    });

    expect(draft.accepted).toBeNull();
    expect(draft.sentBack).toEqual({
      passed: ['run_0', 'run_1', 'run_2', 'run_3'].map((each) =>
        RunId.of(each),
      ),
      theme: SPEC,
      corrected: 3,
      claim:
        'The change updates the hand-written API spec file (openapi.yaml) for the changed endpoints.',
    });
    expect(draftsChange(draft)).toBe(true);
  });

  it('drafts no claim when a claim of the judge already checks the pattern, and still names the runs', () => {
    const draft = judgeDraftOf({
      shortfalls: ['sent-back'],
      claims: [...CLAIMS, 'The change updates the hand-written API spec file.'],
      themes: [SPEC],
      passed: passed('task_1'),
      missed: NO_MISSES,
      failingOf: failing([]),
    });

    expect(draft.sentBack?.claim).toBeNull();
    expect(draft.sentBack?.passed).toHaveLength(1);
    expect(draftsChange(draft)).toBe(false);
  });

  it('rewords the claim accepted work fails most, quoting the reasons the judge gave most', () => {
    const draft = judgeDraftOf({
      shortfalls: ['success'],
      claims: CLAIMS,
      themes: [],
      passed: [],
      missed: [
        {
          claim: 'A claim the judge no longer has.',
          failed: 9,
          mustHold: true,
        },
        { claim: CLAIMS[1] ?? '', failed: 3, mustHold: false },
      ],
      failingOf: failing([
        {
          run: RunId.of('run_a'),
          endedAt: day(1),
          reasons: ['The task fixes a typo; no note on failure.'],
        },
        {
          run: RunId.of('run_b'),
          endedAt: day(2),
          reasons: [
            'No monitoring is named.',
            'The task fixes a typo; no note on failure.',
          ],
        },
      ]),
    });

    expect(draft.sentBack).toBeNull();
    expect(draft.accepted).toEqual({
      claim: CLAIMS[1],
      rewrite:
        'The note says how the team will know when it fails, where the task asks for it.',
      failed: [RunId.of('run_a'), RunId.of('run_b')],
      reasons: [
        'The task fixes a typo; no note on failure.',
        'No monitoring is named.',
      ],
    });
  });

  it('keeps a claim people now correct work for', () => {
    const draft = judgeDraftOf({
      shortfalls: ['success'],
      claims: CLAIMS,
      themes: [
        {
          id: 'pat_note',
          key: 'no-failure-note',
          summary:
            'The note does not say how the team will know when it fails.',
          surfaced: true,
          corrections: [
            { taskId: 'task_1', at: day(5) },
            { taskId: 'task_2', at: day(6) },
          ],
        },
      ],
      passed: [],
      missed: [{ claim: CLAIMS[1] ?? '', failed: 3, mustHold: false }],
      failingOf: failing([
        { run: RunId.of('run_a'), endedAt: day(1), reasons: [] },
      ]),
    });

    expect(draft.accepted).toBeNull();
  });
});
