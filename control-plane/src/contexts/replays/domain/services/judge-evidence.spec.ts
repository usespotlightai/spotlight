import { InvalidJudgeReasonError } from '@replays/domain/exceptions/invalid-judge-reason.error';
import {
  acceptedChangeOf,
  type PinnedHunk,
  type JudgedHandover,
  type JudgedStep,
  JudgeEvidence,
} from '@replays/domain/services/judge-evidence';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const stepOf = (index: number, text = `step ${index}`): JudgedStep => ({
  index,
  kind: 'message',
  tool: null,
  text,
  input: null,
  output: null,
});

const evidenceOf = (steps: readonly JudgedStep[] = [stepOf(3), stepOf(7)]) =>
  JudgeEvidence.of({
    title: 'Retry uploads',
    description: null,
    steps,
    hunks: [
      {
        id: 'api/src/uploads.ts#1',
        path: 'api/src/uploads.ts',
        header: '@@ -1 +1 @@',
        lines: ['-a', '+b'],
      },
    ],
  });

describe('JudgeEvidence', () => {
  it('grounds a reason in the steps and hunks the judge read', () => {
    const reason = evidenceOf().reasonOf({
      text: 'It retried in the request.',
      steps: [7],
      hunks: ['api/src/uploads.ts#1'],
    });

    expect(reason.citations.map((each) => each.kind)).toEqual(['step', 'hunk']);
  });

  it('rejects a reason citing a step that is not there', () => {
    expect(() =>
      evidenceOf().reasonOf({ text: 'It retried.', steps: [99], hunks: [] }),
    ).toThrow(InvalidJudgeReasonError);
  });

  it('rejects a reason citing a hunk that is not there', () => {
    expect(() =>
      evidenceOf().reasonOf({
        text: 'It retried.',
        steps: [],
        hunks: ['api/src/other.ts#4'],
      }),
    ).toThrow(InvalidJudgeReasonError);
  });

  it('rejects a reason citing nothing', () => {
    expect(() =>
      evidenceOf().reasonOf({ text: 'It retried.', steps: [], hunks: [] }),
    ).toThrow(InvalidJudgeReasonError);
  });

  it('keeps only the grounded reasons of a verdict', () => {
    expect(
      evidenceOf().groundedReasons([
        { text: 'Grounded.', steps: [3], hunks: [] },
        { text: 'Made up.', steps: [42], hunks: [] },
      ]),
    ).toHaveLength(1);
  });

  it('leaves the earliest steps out for length, keeping each step’s place', () => {
    const long = 'x'.repeat(30_000);
    const evidence = evidenceOf([
      stepOf(0, long),
      stepOf(1, long),
      stepOf(2, long),
      stepOf(3, long),
    ]);

    expect(evidence.steps.map((each) => each.index)).toEqual([2, 3]);
    expect(evidence.stepsLeftOut).toBe(2);
    expect(() =>
      evidence.reasonOf({ text: 'Early on.', steps: [0], hunks: [] }),
    ).toThrow(InvalidJudgeReasonError);
  });

  it('clips the task’s title and description', () => {
    const evidence = JudgeEvidence.of({
      title: 't'.repeat(1_000),
      description: 'd'.repeat(10_000),
      steps: [],
      hunks: [],
    });

    expect(evidence.title.length).toBeLessThanOrEqual(302);
    expect(evidence.description?.length).toBeLessThanOrEqual(4_002);
  });

  it('clips each hunk line, and leaves the last hunks out once their characters run long', () => {
    const hunks = Array.from({ length: 200 }, (_, at) => ({
      id: `api/src/big.ts#${at + 1}`,
      path: 'api/src/big.ts',
      header: '@@ -1 +1 @@',
      lines: [`+${'x'.repeat(2_000)}`],
    }));
    const evidence = JudgeEvidence.of({
      title: 'Big change',
      description: null,
      steps: [],
      hunks,
    });

    expect(evidence.hunks[0]?.lines[0]?.length).toBeLessThanOrEqual(502);
    expect(evidence.hunks.length).toBeLessThan(200);
    expect(evidence.hunksLeftOut).toBe(200 - evidence.hunks.length);
    expect(
      evidence.hunks.reduce(
        (sum, hunk) => sum + hunk.lines.join('').length + hunk.header.length,
        0,
      ),
    ).toBeLessThanOrEqual(60_000);
  });

  it('tells a long hunk’s first lines and says how many it left out, then goes on to the next hunks', () => {
    const evidence = JudgeEvidence.of({
      title: 'New module',
      description: null,
      steps: [],
      hunks: [
        {
          id: 'api/src/generated.ts#1',
          path: 'api/src/generated.ts',
          header: '@@ -0,0 +1,1500 @@',
          lines: Array.from(
            { length: 1_500 },
            (_, at) => `+export const value${at} = ${at};`,
          ),
        },
        {
          id: 'api/src/uploads.ts#1',
          path: 'api/src/uploads.ts',
          header: '@@ -1 +1 @@',
          lines: ['-upload()', '+retry(upload)'],
        },
      ],
    });

    const generated = firstOf(evidence.hunks);
    const uploads = itemAt(evidence.hunks, 1);
    expect(generated?.lines).toHaveLength(201);
    expect(itemAt(generated?.lines ?? [], 200)).toBe('… 1300 more lines');
    expect(uploads?.id).toBe('api/src/uploads.ts#1');
    expect(evidence.hunksLeftOut).toBe(0);
  });

  it('stops at the first hunk that does not fit and leaves out every hunk after it', () => {
    const wide = (id: string) => ({
      id,
      path: 'api/src/wide.ts',
      header: '@@ -1 +1 @@',
      lines: Array.from({ length: 100 }, () => `+${'x'.repeat(400)}`),
    });
    const evidence = JudgeEvidence.of({
      title: 'Wide change',
      description: null,
      steps: [],
      hunks: [
        wide('api/src/wide.ts#1'),
        wide('api/src/wide.ts#2'),
        {
          id: 'api/src/uploads.ts#1',
          path: 'api/src/uploads.ts',
          header: '@@ -1 +1 @@',
          lines: ['+retry(upload)'],
        },
      ],
    });

    expect(evidence.hunks.map((each) => each.id)).toEqual([
      'api/src/wide.ts#1',
    ]);
    expect(evidence.hunksLeftOut).toBe(2);
  });

  it('counts a fixed share of the budget for every step, however short', () => {
    const evidence = evidenceOf(
      Array.from({ length: 5_000 }, (_, at) => stepOf(at, '')),
    );

    expect(evidence.steps.length).toBeLessThan(5_000);
    expect(evidence.stepsLeftOut).toBe(5_000 - evidence.steps.length);
  });

  it('gives the note the accepted run handed over with as the reference, whole where a planning note is long, clipped past that, and where it handed the task', () => {
    const referenceOf = (note: string) =>
      evidenceOf().referenceOf({
        source: 'accepted-handover',
        handover: { note, to: { kind: 'station', name: 'Spec' } },
      });
    const planned = `${'n'.repeat(6_000)}\nDecisions for a person: none.`;

    expect(referenceOf(planned)).toEqual({
      source: 'accepted-handover',
      handover: { note: planned, to: { kind: 'station', name: 'Spec' } },
    });

    const long = referenceOf('n'.repeat(20_000));

    expect(
      long?.source === 'accepted-handover' ? long.handover.note.length : null,
    ).toBeLessThanOrEqual(12_002);
  });
});

const HANDED_OVER: JudgedHandover = {
  note: 'Clear to plan: yes.',
  to: { kind: 'station', name: 'Spec' },
};

const pinnedOf = (
  repository: string | null,
  pushed: boolean,
  line: string,
): PinnedHunk => ({
  id: `${repository ?? ''}:api/src/probes.ts#0`,
  path: 'api/src/probes.ts',
  header: '@@ -1,2 +1,3 @@',
  lines: ['-a', line],
  repository,
  pushed,
});

const judgedOf = ({ repository: _, pushed: __, ...hunk }: PinnedHunk) => hunk;

// The run's stack diffs from where it began, so after a rebase onto a moved main it holds main's commits too.
const REBASED_STACK = pinnedOf(
  'api',
  false,
  '+status_code 100-599, merged on main meanwhile',
);

const JOURNALLED = {
  id: 'api/api/src/probes.ts#0',
  path: 'api/api/src/probes.ts',
  header: '@@ -1 +1 @@',
  lines: ['-a', '+checked_at not in the future'],
};

const NO_STACK = { stacks: false, hunks: [] };

describe('acceptedChangeOf', () => {
  it('is the pull request where a person pushed', () => {
    const push = pinnedOf('api', true, '+fixed');

    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [push] },
        { hunks: [JOURNALLED], handover: null, ownChange: null },
      ),
    ).toEqual({ source: 'pull-request', hunks: [judgedOf(push)] });
  });

  it('is the accepted run’s journalled change, not its stack, so a run that rebased onto a moved base gives only its own change (R11-P3-60)', () => {
    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [REBASED_STACK] },
        { hunks: [JOURNALLED], handover: HANDED_OVER, ownChange: null },
      ),
    ).toEqual({ source: 'accepted-run', hunks: [JOURNALLED] });
  });

  it('adds the run’s journalled change in a repository no one pushed to, not its stack there', () => {
    const push = pinnedOf('docs', true, '+fixed docs');

    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [push, REBASED_STACK] },
        {
          hunks: [
            JOURNALLED,
            { ...JOURNALLED, id: 'docs/a.md#0', path: 'docs/a.md' },
          ],
          handover: null,
          ownChange: null,
        },
      ),
    ).toEqual({
      source: 'pull-request',
      hunks: [judgedOf(push), JOURNALLED],
    });
  });

  it('leaves out the run’s journalled change in a pushed repository whose checkout folder differs only in case', () => {
    const push = pinnedOf('API', true, '+fixed');

    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [push] },
        { hunks: [JOURNALLED], handover: null, ownChange: null },
      ),
    ).toEqual({ source: 'pull-request', hunks: [judgedOf(push)] });
  });

  it('is the run’s stack where its journal holds no change', () => {
    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [REBASED_STACK] },
        { hunks: [], handover: null, ownChange: null },
      ),
    ).toEqual({ source: 'accepted-run', hunks: [judgedOf(REBASED_STACK)] });
  });

  it('is the note the run handed over with, where it changed no file and pinned no stack', () => {
    expect(
      acceptedChangeOf(NO_STACK, {
        hunks: [],
        handover: HANDED_OVER,
        ownChange: null,
      }),
    ).toEqual({ source: 'accepted-handover', handover: HANDED_OVER });
  });

  it('is nothing for a run that pinned a stack, changed no file the judge can see, or handed nothing over', () => {
    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [] },
        { hunks: [], handover: HANDED_OVER, ownChange: null },
      ),
    ).toBeNull();
    expect(
      acceptedChangeOf(NO_STACK, {
        hunks: [],
        handover: null,
        ownChange: null,
      }),
    ).toBeNull();
    expect(acceptedChangeOf(NO_STACK, null)).toBeNull();
  });

  it('is the handover of a review that committed nothing, though its branch carries the work before it', () => {
    const implementation = pinnedOf('qa-tidepool', false, '+CHANGELOG entry');

    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [implementation] },
        { hunks: [JOURNALLED], handover: HANDED_OVER, ownChange: false },
      ),
    ).toEqual({ source: 'accepted-handover', handover: HANDED_OVER });
  });

  it('is the handover of a run that committed nothing, whatever a person pushed after it', () => {
    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [pinnedOf('api', true, '+fixed')] },
        { hunks: [], handover: HANDED_OVER, ownChange: false },
      ),
    ).toEqual({ source: 'accepted-handover', handover: HANDED_OVER });
  });

  it('is the change of a run that made a change of its own, or that did not say, though it handed over a note', () => {
    for (const ownChange of [true, null]) {
      expect(
        acceptedChangeOf(
          { stacks: true, hunks: [REBASED_STACK] },
          { hunks: [JOURNALLED], handover: HANDED_OVER, ownChange },
        ),
      ).toEqual({ source: 'accepted-run', hunks: [JOURNALLED] });
    }
  });

  it('is a change where a run that committed nothing handed over no note', () => {
    expect(
      acceptedChangeOf(
        { stacks: true, hunks: [REBASED_STACK] },
        { hunks: [JOURNALLED], handover: null, ownChange: false },
      ),
    ).toEqual({ source: 'accepted-run', hunks: [JOURNALLED] });
  });
});
