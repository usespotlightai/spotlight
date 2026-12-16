import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import {
  CLASSING_TASKS,
  PatternAim,
} from '@replays/domain/value-objects/pattern-aim.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const aim = (gate: 'yes' | 'conditional' = 'yes') =>
  PatternAim.of({
    code: 'code',
    shows: 'The run uses 60% or more of its context window',
    gate,
    tasks: [TaskId.of('a'), TaskId.of('b')],
    runs: [{ runId: RunId.of('run_a'), taskId: TaskId.of('a') }],
  });

const seen = (
  shown: number,
  scored: number,
  otherShown = 0,
  otherScored = 10,
) => ({
  tasks: Math.min(2, scored),
  shown,
  scored,
  otherShown,
  otherScored,
  otherTasks: Math.min(5, otherScored),
});

describe('the pattern a search aims at', () => {
  it('leaves nothing to remove once the live config has none of the unused parts it names (R11-P1-73)', () => {
    const unused = PatternAim.of({
      code: '{"mode":"unused-skill"}',
      shows: 'The tool checks never runs',
      gate: 'no',
      proof: 'canary',
      tasks: [],
      runs: [],
      unused: [{ part: 'tool', name: 'checks' }],
    });

    expect(unused.leavesNothingToRemove({ key: 'build', tools: [] })).toBe(
      true,
    );
    expect(
      unused.leavesNothingToRemove({ key: 'build', tools: ['checks'] }),
    ).toBe(false);
    expect(
      unused.leavesNothingToRemove({
        key: 'build',
        tools: [{ key: 'checks' }],
      }),
    ).toBe(false);
    expect(aim().leavesNothingToRemove({ key: 'build', tools: [] })).toBe(
      false,
    );
  });

  it('is task-bound when the seed shows it in at least half its replays of the pattern’s tasks, and a rate failure below', () => {
    expect(aim().failureKind).toBeNull();
    expect(aim().reproducedAs(seen(2, 4)).failureKind).toBe('task-bound');
    expect(aim().reproducedAs(seen(1, 4)).failureKind).toBe('rate');
    expect(aim().reproducedAs(seen(0, 0)).failureKind).toBe('unmeasured');
  });

  it('is unmeasured when more of its replays never started their agent than were scored, whatever the few scored showed (R9)', () => {
    expect(
      aim().reproducedAs({ ...seen(0, 2), unstarted: 3 }).failureKind,
    ).toBe('unmeasured');
    expect(aim().reproducedAs({ ...seen(2, 2), unstarted: 3 }).rateCause).toBe(
      null,
    );
    expect(
      aim().reproducedAs({ ...seen(0, 2), unstarted: 2 }).failureKind,
    ).toBe('rate');
    expect(
      aim().reproducedAs({ ...seen(2, 3), unstarted: 3 }).failureKind,
    ).toBe('task-bound');
  });

  it('tells why it is unmeasured: too few replays started, or none was scored (R9)', () => {
    expect(
      aim().reproducedAs({ ...seen(0, 2), unstarted: 3 }).unmeasuredCause,
    ).toBe('unstarted');
    expect(
      aim().reproducedAs({ ...seen(0, 0), unstarted: 1 }).unmeasuredCause,
    ).toBe('unstarted');
    expect(aim().reproducedAs(seen(0, 0)).unmeasuredCause).toBe('unscored');
    expect(
      aim().reproducedAs({ ...seen(0, 2), unstarted: 2 }).unmeasuredCause,
    ).toBe(null);
    expect(aim().unmeasuredCause).toBe(null);
  });

  it('keeps that its signal counts failing tool calls once reproduced, and when it goes to a canary', () => {
    const failing = PatternAim.of({
      code: 'code',
      shows: 'The run calls a skill that does not exist',
      gate: 'yes',
      tasks: [TaskId.of('a')],
      runs: [],
      countsToolErrors: true,
    });

    expect(failing.reproducedAs(seen(2, 2)).countsToolErrors).toBe(true);
    expect(failing.forCanary().countsToolErrors).toBe(true);
    expect(aim().countsToolErrors).toBe(false);
  });

  it('needs a conditional signal to show above the other tasks as well', () => {
    expect(aim('conditional').reproducedAs(seen(2, 4, 6, 10)).failureKind).toBe(
      'rate',
    );
    expect(aim('conditional').reproducedAs(seen(3, 4, 6, 10)).failureKind).toBe(
      'task-bound',
    );
  });

  it('is station-wide when its own and the other tasks both show it on most replays, by a one-sided exact test at 0.05, whatever its gate (DOP-52)', () => {
    const wide = aim('conditional').reproducedAs(seen(6, 6, 15, 15));

    expect(wide.failureKind).toBe('station-wide');
    expect(wide.rateCause).toBeNull();
    expect(aim().reproducedAs(seen(6, 6, 15, 15)).failureKind).toBe(
      'station-wide',
    );
    expect(aim().reproducedAs(seen(5, 5, 5, 5)).failureKind).toBe(
      'station-wide',
    );
    expect(aim().reproducedAs(seen(4, 4, 15, 15)).failureKind).toBe(
      'task-bound',
    );
    expect(aim().reproducedAs(seen(6, 6, 10, 15)).failureKind).toBe(
      'task-bound',
    );
    expect(
      aim().reproducedAs({ ...seen(6, 6, 15, 15), otherTasks: 1 }).failureKind,
    ).toBe('task-bound');
    expect(
      aim().reproducedAs({ ...seen(6, 6, 15, 15), otherTasks: undefined })
        .failureKind,
    ).toBe('task-bound');
  });

  it('says why a rate failure is one: rare on its own tasks, or no more often on them than on the others', () => {
    expect(aim().reproducedAs(seen(1, 4)).rateCause).toBe('rare');
    expect(aim().reproducedAs(seen(0, 4)).rateCause).toBe('rare');
    expect(aim('conditional').reproducedAs(seen(4, 4, 4, 4)).rateCause).toBe(
      'too-few',
    );
    expect(aim('conditional').reproducedAs(seen(4, 5, 5, 5)).rateCause).toBe(
      'unbound',
    );
    expect(aim('conditional').reproducedAs(seen(2, 4, 6, 10)).rateCause).toBe(
      'unbound',
    );
    expect(aim().reproducedAs(seen(2, 4)).rateCause).toBeNull();
    expect(aim().reproducedAs(seen(0, 0)).rateCause).toBeNull();
  });

  it('says a pattern on every replay of too few of its tasks is too few to tell, not unbound (R11-P3-36)', () => {
    const few = aim('conditional').reproducedAs({
      ...seen(4, 4, 8, 8),
      tasks: 2,
    });

    expect(few.failureKind).toBe('rate');
    expect(few.rateCause).toBe('too-few');
    expect(
      aim('conditional').reproducedAs({
        ...seen(6, 6, 4, 4),
        tasks: 3,
        otherTasks: 1,
      }).rateCause,
    ).toBe('too-few');
  });

  it('classes station-wide on the fewest pattern tasks a quiet split keeps searched, on their paired replays (R11-P3-36)', () => {
    expect(CLASSING_TASKS).toBe(3);
    expect(
      aim('conditional').reproducedAs({
        ...seen(2 * CLASSING_TASKS, 2 * CLASSING_TASKS, 8, 8),
        tasks: CLASSING_TASKS,
      }).failureKind,
    ).toBe('station-wide');
  });

  it('refuses a pattern without tasks, runs of other tasks, or more shown than scored', () => {
    expect(() =>
      PatternAim.of({
        code: 'c',
        shows: 's',
        gate: 'yes',
        tasks: [],
        runs: [],
      }),
    ).toThrow(InvalidSearchError);
    expect(() =>
      PatternAim.of({
        code: 'c',
        shows: 's',
        gate: 'yes',
        tasks: [TaskId.of('a')],
        runs: [{ runId: RunId.of('r'), taskId: TaskId.of('z') }],
      }),
    ).toThrow(InvalidSearchError);
    expect(() => aim().reproducedAs(seen(5, 4))).toThrow(InvalidSearchError);
  });
});

describe('a pattern a search compares on a judged claim', () => {
  const claimed = (claim: string, proof: 'replay' | 'canary' = 'replay') =>
    PatternAim.of({
      code: 'code',
      shows: 'A judge finds the run makes the mistake',
      gate: 'conditional',
      tasks: [TaskId.of('a')],
      runs: [],
      proof,
      claim,
    });

  it('has its replays judged on the claim, kept when it is reproduced, and none when it goes to a canary', () => {
    const aimed = claimed('The run does the work without the mistake.');

    expect(aimed.judgedClaim).toBe(
      'The run does the work without the mistake.',
    );
    expect(
      aimed.reproducedAs({
        tasks: 1,
        shown: 2,
        scored: 2,
        otherShown: 0,
        otherScored: 4,
      }).judgedClaim,
    ).toBe('The run does the work without the mistake.');
    expect(aimed.forCanary().judgedClaim).toBeNull();
    expect(aimed.forCanary().claim).toBe(
      'The run does the work without the mistake.',
    );
  });

  it('refuses a claim a judge could not take: blank, or longer than a claim may be', () => {
    expect(() => claimed(' ')).toThrow(InvalidSearchError);
    expect(() => claimed('x'.repeat(501))).toThrow(InvalidSearchError);
  });
});

describe('a pattern a search proposes a change for a canary on', () => {
  const canary = (tasks: readonly string[]) =>
    PatternAim.of({
      code: '{"mode":"unused-skill"}',
      shows: 'Build never loads the skill release-notes',
      gate: 'no',
      tasks: tasks.map((each) => TaskId.of(each)),
      runs: [],
      proof: 'canary',
      unused: [{ part: 'skill', name: 'release-notes' }],
    });
  const entries = (tasks: readonly string[]) =>
    tasks.map((each, at) => ({
      runId: RunId.of(`run_${at}`),
      taskId: TaskId.of(each),
    }));

  it('splits only the entries outside its tasks, and none when every entry is one of them, which a split refuses as too small', () => {
    expect(
      canary(['a'])
        .splitOf(entries(['a', 'b', 'c']))
        .map((each) => each.taskId.value),
    ).toEqual(['b', 'c']);
    expect(canary(['a', 'b']).splitOf(entries(['a', 'b']))).toEqual([]);
    expect(
      HeldOutSplit.tryDraw({
        searchId: SearchId.of('search_1'),
        entries: [],
        hash: (text) => text,
      }),
    ).toBe('too-small');
  });

  it('may have no tasks, and never a reproduction or replay proof without a signal', () => {
    expect(canary([]).provesOnCanary).toBe(true);
    expect(() =>
      PatternAim.of({
        code: '{"mode":"unused-skill"}',
        shows: 'Build never loads a skill',
        gate: 'no',
        tasks: [],
        runs: [],
      }),
    ).toThrow(InvalidSearchError);
    expect(() =>
      PatternAim.of({
        code: '{"mode":"unused-skill"}',
        shows: 'Build never loads a skill',
        gate: 'no',
        tasks: [],
        runs: [],
        proof: 'canary',
        reproduction: {
          tasks: 0,
          shown: 0,
          scored: 0,
          otherShown: 0,
          otherScored: 0,
        },
      }),
    ).toThrow(InvalidSearchError);
  });

  it('keeps the reproduction of a quiet station’s seed that sent it on to a canary, and spends as the replay search it started as (DOP-59)', () => {
    const quiet = PatternAim.of({
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls bash, and the call fails',
      gate: 'yes',
      tasks: [TaskId.of('a'), TaskId.of('b')],
      runs: [],
      quiet: true,
    });
    const reproduction = {
      tasks: 2,
      shown: 1,
      scored: 4,
      otherShown: 0,
      otherScored: 4,
    };
    const sent = quiet.reproducedAs(reproduction).forCanary();

    expect(sent).toMatchObject({ proof: 'canary', reproduction, quiet: true });
    expect(sent.failureKind).toBe('rate');
    expect(sent.setOutToProveByReplay).toBe(true);
    expect(quiet.forCanary().setOutToProveByReplay).toBe(false);
    expect(quiet.setOutToProveByReplay).toBe(true);
  });
});

describe('PatternAim low risk (R11-P2-61)', () => {
  const removal = PatternAim.of({
    code: '{"mode":"unused-skill"}',
    shows: 'The skill deploy-runbook is never read',
    gate: 'no',
    proof: 'canary',
    tasks: [],
    runs: [],
    unused: [
      { part: 'skill', name: 'deploy-runbook' },
      { part: 'tool', name: 'web' },
    ],
  });
  const removed = (part: string, name: string) => ({
    part,
    name,
    kind: 'removed' as const,
    was: null,
    now: null,
  });

  it('aims at a low-risk change only when a canary proves a fix that removes what no run used', () => {
    expect(removal.aimsAtLowRiskChange).toBe(true);
    expect(
      PatternAim.of({
        code: '{"mode":"failing-tool-call","failure":"f"}',
        shows: 'The run calls bash, and the call fails',
        gate: 'no',
        proof: 'canary',
        tasks: [],
        runs: [],
      }).aimsAtLowRiskChange,
    ).toBe(false);
    expect(
      PatternAim.of({
        code: '{"mode":"unused-skill"}',
        shows: 'The skill deploy-runbook is never read',
        gate: 'yes',
        tasks: [TaskId.of('a')],
        runs: [],
        unused: [{ part: 'skill', name: 'deploy-runbook' }],
      }).aimsAtLowRiskChange,
    ).toBe(false);
  });

  it('takes a change as low risk only when it removes nothing but unused skills or tools', () => {
    expect(removal.isLowRisk([removed('skill', 'deploy-runbook')])).toBe(true);
    expect(
      removal.isLowRisk([
        removed('skill', 'deploy-runbook'),
        removed('tool', 'web'),
      ]),
    ).toBe(true);
    expect(removal.isLowRisk([])).toBe(false);
    expect(removal.isLowRisk([removed('skill', 'release-notes')])).toBe(false);
    expect(
      removal.isLowRisk([
        removed('skill', 'deploy-runbook'),
        {
          part: 'prompt',
          name: null,
          kind: 'changed',
          was: 'a',
          now: 'b',
        },
      ]),
    ).toBe(false);
  });

  it('goes on without trusted replays only for a low-risk change', () => {
    expect(removal.withoutReplayTrust().replaysUntrusted).toBe(true);
    expect(removal.withoutReplayTrust().forCanary().replaysUntrusted).toBe(
      true,
    );
    expect(() =>
      PatternAim.of({
        code: '{"mode":"failing-tool-call","failure":"f"}',
        shows: 'The run calls bash, and the call fails',
        gate: 'no',
        proof: 'canary',
        tasks: [],
        runs: [],
        replaysUntrusted: true,
      }),
    ).toThrow(InvalidSearchError);
  });
});

describe('the cost ladder of a pattern aim (R11-P2-75)', () => {
  const cost = (lowersCost = true) =>
    PatternAim.of({
      code: '{"detector":"cost-outlier"}',
      shows: 'Runs cost more than they used to',
      gate: 'yes',
      tasks: [TaskId.of('a')],
      runs: [],
      lowersCost,
    });
  const model = (now: string) => ({
    part: 'model',
    name: null,
    kind: 'changed' as const,
    was: 'opus',
    now,
  });

  it('steps down only for a cost pattern it proves by replay, each model once, and never on a canary', () => {
    const ladder = cost().steppingDown(['haiku', 'sonnet']);

    expect(ladder.stepsDownTheLadder).toBe(true);
    expect(ladder.forCanary().stepsDownTheLadder).toBe(false);
    expect(() => cost(false).steppingDown(['haiku'])).toThrow(
      InvalidSearchError,
    );
    expect(() => cost().steppingDown(['haiku', 'haiku'])).toThrow(
      InvalidSearchError,
    );
  });

  it('takes a candidate as its rung only when it changes the model to that rung, and at most the effort with it', () => {
    const ladder = cost().steppingDown(['haiku', 'sonnet']);

    expect(ladder.isRung([model('haiku')], 'haiku')).toBe(true);
    expect(
      ladder.isRung(
        [
          model('haiku'),
          {
            part: 'effort',
            name: null,
            kind: 'changed',
            was: 'high',
            now: 'low',
          },
        ],
        'haiku',
      ),
    ).toBe(true);
    expect(ladder.isRung([model('sonnet')], 'haiku')).toBe(false);
    expect(
      ladder.isRung(
        [
          model('haiku'),
          { part: 'prompt', name: null, kind: 'changed', was: 'a', now: 'b' },
        ],
        'haiku',
      ),
    ).toBe(false);
  });
});
