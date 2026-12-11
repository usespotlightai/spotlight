import {
  RunDigest,
  type WastedLookup,
  wastedLookupKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { RUN_DIGEST_RETENTION_MS } from '@maintenance/domain/services/usage-detectors/digest-detection';
import {
  keepsWastedLookupsFor,
  runWastedLookupsOf,
  WASTED_ORDER_MOST_FOUND,
  WASTED_ORDER_RECENT_WITHIN_MS,
  WASTED_ORDER_SETTLE_PERCENT,
  WASTED_ORDER_SETTLE_WITHIN_MS,
  WASTED_ORDER_SHARE_PERCENT,
  WASTED_ORDER_WINDOW_RUNS,
  wastedLookupsReadOf,
  wastedLookupsReadSince,
  wastedOrderFindings,
  wastedOrderSettling,
} from '@maintenance/domain/services/usage-detectors/wasted-order';
import {
  DIGEST_PART_SHAPES,
  DIGEST_SHAPE,
} from '@maintenance/domain/value-objects/digest-shape';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import {
  comebackMeasureOf,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  RunWastedLookups,
  WastedLookupsRead,
} from '@maintenance/domain/value-objects/wasted-lookups-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-30T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

const byText = (a: string, b: string): number => a.localeCompare(b);

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

const RULE = USAGE_DETECTOR_RULES['wasted-order'];

const OLD_AGENT = 'agent_old';

const NEW_AGENT = 'agent_new';

const SEARCHED: WastedLookup = {
  lookupKind: 'search',
  lookupTool: 'Grep',
  lookupTarget: 'UserService',
  lookupStep: 4,
  laterTool: 'Read',
  laterKey: 'repo/AGENTS.md',
  laterStep: 19,
  calls: 14,
  cost: { amount: 0.12, currency: 'USD' },
  example: 'UserService lives in repo/src/services/user.ts',
};

const READ: WastedLookup = {
  ...SEARCHED,
  lookupKind: 'read',
  lookupTool: 'Read',
  lookupTarget: 'repo/src/config.ts',
  laterTool: 'Skill',
  laterKey: '{"skill":"repo-map"}',
  example: 'Config: repo/src/config.ts',
};

let made = 0;

const run = (
  pairs: readonly WastedLookup[] | null,
  at: Date,
  task = `task_${made % 4}`,
  agent: string | null = OLD_AGENT,
): RunWastedLookups => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(task),
    beganAt: at,
    agentFingerprint: agent,
    pairs,
  };
};

const hoursAgo = (hours: number): Date =>
  new Date(NOW.getTime() - hours * HOUR_MS);

const hoursAfter = (from: Date, hours: number): Date =>
  new Date(from.getTime() + hours * HOUR_MS);

const runs = (
  count: number,
  pairs: (index: number) => readonly WastedLookup[] | null,
  at: (index: number) => Date = (index) => hoursAgo(count - index),
  agent: string | null = OLD_AGENT,
): RunWastedLookups[] =>
  Array.from({ length: count }, (_, index) =>
    run(pairs(index), at(index), `task_${index % 4}`, agent),
  );

const read = (each: readonly RunWastedLookups[]): WastedLookupsRead => ({
  kind: 'read',
  runs: each,
});

const findingsOf = (
  each: readonly RunWastedLookups[],
): readonly UsageFinding[] => {
  const found = wastedOrderFindings({
    station: STATION,
    read: read(each),
    now: NOW,
  });

  return found.kind === 'measured' ? found.findings : [];
};

const showing = (share: number, of = WASTED_ORDER_WINDOW_RUNS) =>
  runs(of, (index) => (index < share ? [SEARCHED] : []));

const proseText = (paragraph: ProseParagraph | null | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the wasted order detector', () => {
  it('reads as the station looking up what a later call gives, with the share and the limit', () => {
    const [finding] = findingsOf(showing(18));

    expect(finding.prose?.headline).toBe(
      'Implementation runs look up what a later call gives them',
    );
    expect(proseText(finding.prose?.paragraphs[0])).toBe(
      '18 of the last 30 runs at Implementation search for UserService with Grep first. A later call to Read repo/AGENTS.md gives the same thing. That is 60% of the runs, on 4 tasks. The limit is 50% of the runs.',
    );
    expect(proseText(finding.prose?.paragraphs[1])).toBe(
      'The median run makes 14 calls between the lookup and the later call. These calls cost $0.12 in the median run.',
    );
    expect(proseText(finding.prose?.proposal)).toBe(
      'Change the station prompt so that the agents call Read repo/AGENTS.md first, before they search for UserService with Grep.',
    );
  });

  it('names its numbers as constants, and routes the pattern to a station config search', () => {
    expect(WASTED_ORDER_WINDOW_RUNS).toBe(30);
    expect(WASTED_ORDER_SHARE_PERCENT).toBe(50);
    expect(WASTED_ORDER_SETTLE_PERCENT).toBe(50);
    expect(WASTED_ORDER_RECENT_WITHIN_MS).toBe(14 * DAY_MS);
    expect(WASTED_ORDER_SETTLE_WITHIN_MS).toBe(28 * DAY_MS);
    expect(WASTED_ORDER_MOST_FOUND).toBe(5);
    expect(RULE).toMatchObject({
      type: 'station',
      subject: 'sequence',
      evidence: { runs: 10, tasks: 3 },
      settle: { kind: 'runs', runs: 10 },
      digestShape: DIGEST_PART_SHAPES.shellLookups,
    });
    expect(RULE.digestShape).toBeLessThanOrEqual(DIGEST_SHAPE);
    expect(comebackMeasureOf('wasted-order', WASTED_ORDER_SHARE_PERCENT)).toBe(
      90,
    );
    expect(keepsWastedLookupsFor(RUN_DIGEST_RETENTION_MS)).toBe(true);
    expect(keepsWastedLookupsFor(WASTED_ORDER_SETTLE_WITHIN_MS - 1)).toBe(
      false,
    );
  });

  it('finds a pair in 50% or more of the last 30 runs, and not in fewer', () => {
    expect(findingsOf(showing(15))).toHaveLength(1);
    expect(findingsOf(showing(14))).toEqual([]);
  });

  it('judges only the last 30 runs it read in the last 14 days', () => {
    const older = runs(
      10,
      () => [SEARCHED],
      (index) => hoursAgo(200 + index),
    );
    const stale = runs(
      30,
      () => [SEARCHED],
      (index) =>
        new Date(
          NOW.getTime() - WASTED_ORDER_RECENT_WITHIN_MS - (index + 1) * HOUR_MS,
        ),
    );

    expect(findingsOf([...older, ...showing(14)])).toEqual([]);
    expect(findingsOf([...stale, ...runs(30, () => [])])).toEqual([]);
  });

  it('needs at least 10 runs read on 3 tasks, and the pair on 3 tasks', () => {
    expect(findingsOf(runs(9, () => [SEARCHED]))).toEqual([]);
    expect(
      findingsOf(
        Array.from({ length: 12 }, (_, index) =>
          run([SEARCHED], hoursAgo(12 - index), `task_${index % 2}`),
        ),
      ),
    ).toEqual([]);
    expect(
      findingsOf([
        ...Array.from({ length: 16 }, (_, index) =>
          run([SEARCHED], hoursAgo(40 - index), `task_${index % 2}`),
        ),
        ...runs(14, () => []),
      ]),
    ).toEqual([]);
    expect(findingsOf(runs(10, () => [SEARCHED]))).toHaveLength(1);
  });

  it('keeps each pair apart: the same lookup named by another later call is another pattern', () => {
    const other = { ...SEARCHED, laterTool: 'Skill', laterKey: null };
    const found = findingsOf(
      runs(30, (index) => (index < 15 ? [SEARCHED] : [other])),
    );

    expect(found.map((each) => each.subject ?? '').sort(byText)).toEqual(
      [wastedLookupKeyOf(SEARCHED), wastedLookupKeyOf(other)].sort(byText),
    );
  });

  it(`finds at most ${WASTED_ORDER_MOST_FOUND} pairs, the most shown first`, () => {
    const many = Array.from({ length: 7 }, (_, n) => ({
      ...SEARCHED,
      lookupTarget: `Service${n}x`,
    }));
    const found = findingsOf(
      runs(30, (index) => (index < 20 ? many : many.slice(0, 1))),
    );

    expect(found).toHaveLength(WASTED_ORDER_MOST_FOUND);
    expect(found[0]?.subject).toBe(wastedLookupKeyOf(many[0]));
  });

  it('leaves out runs it could not read, and says how many', () => {
    const [finding] = findingsOf([
      ...runs(
        4,
        () => null,
        (index) => hoursAgo(index + 0.5),
      ),
      ...runs(20, () => [SEARCHED]),
    ]);

    expect(finding.runs).toBe(20);
    expect(finding.facts).toContainEqual({
      label: 'Runs not read',
      value: '4 of 24 runs could not be read, left out',
    });
  });

  it('gives the sequence, the runs that show it, and the calls and cost the later call made unnecessary, with a template summary and the hint for the search', () => {
    const [finding] = findingsOf(
      runs(30, (index) =>
        index < 20
          ? [SEARCHED]
          : index < 24
            ? [{ ...SEARCHED, calls: 6, cost: null }]
            : [],
      ),
    );

    expect(finding).toMatchObject({
      detector: 'wasted-order',
      subject: wastedLookupKeyOf(SEARCHED),
      summary:
        'Implementation runs search Grep "UserService" before Read repo/AGENTS.md names it, in 80% of the last 30 runs',
      proposal:
        'Change the station prompt so that the agents call Read repo/AGENTS.md first, before they search Grep "UserService"',
      measure: { value: 80, threshold: 50, unit: '% of runs', currency: null },
      runs: 30,
      tasks: 4,
      agentFingerprint: OLD_AGENT,
    });
    expect(finding.facts).toEqual([
      { label: 'Lookup', value: 'Grep "UserService"' },
      { label: 'Named later by', value: 'Read repo/AGENTS.md' },
      {
        label: 'Runs that show it',
        value: '24 of the last 30 runs, on 4 tasks',
      },
      {
        label: 'Calls between the lookup and the later call',
        value: '14 per run, median, 304 in all',
      },
      {
        label: 'Cost between the lookup and the later call',
        value: '$0.12 per run, median over 20 runs, $2.40 in all',
      },
    ]);
  });

  it('shows a read lookup by its path, and a later call by its tool alone when it has no key', () => {
    const [finding] = findingsOf(runs(12, () => [{ ...READ, laterKey: null }]));

    expect(finding.summary).toBe(
      'Implementation runs read repo/src/config.ts before Skill names it, in 100% of the last 12 runs',
    );
  });

  it('shows up to 3 example runs of different tasks, latest first, citing the steps of the lookup and of the later call', () => {
    const [finding] = findingsOf(runs(12, () => [SEARCHED]));

    expect(finding.examples).toHaveLength(3);
    expect(
      new Set(finding.examples.map((each) => each.taskId.value)).size,
    ).toBe(3);
    expect(finding.examples[0]).toMatchObject({
      runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
      note: 'Searched Grep "UserService" at step 4, then Read repo/AGENTS.md named it at step 19, after 14 calls and $0.12',
      output: 'UserService lives in repo/src/services/user.ts',
      steps: [4, 19],
    });
  });

  it('finds nothing when the digests are cut or not yet built', () => {
    for (const each of [
      { kind: 'undigested' } as const,
      { kind: 'cut', cap: { most: 2_000, of: 'runs' } } as const,
    ]) {
      expect(
        wastedOrderFindings({ station: STATION, read: each, now: NOW }),
      ).toEqual({ kind: 'unmeasured' });
    }
  });

  it('finds a pair exactly when it is in 50% or more of a window of 10 or more runs on 3 or more tasks, on 3 or more tasks itself, whatever the order of the runs', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            pairs: fc.option(fc.subarray([SEARCHED, READ])),
            task: fc.constantFrom('task_a', 'task_b', 'task_c', 'task_d'),
            hours: fc.integer({ min: 1, max: 400 }),
          }),
          { maxLength: 45 },
        ),
        (drawn) => {
          const each = drawn.map((one, index) =>
            run(one.pairs, hoursAgo(one.hours + index / 100), one.task),
          );
          const recent = [...each]
            .filter(
              (one) =>
                one.pairs !== null &&
                one.beganAt.getTime() >=
                  NOW.getTime() - WASTED_ORDER_RECENT_WITHIN_MS,
            )
            .sort((a, b) => a.beganAt.getTime() - b.beganAt.getTime())
            .slice(-WASTED_ORDER_WINDOW_RUNS);
          const expected = [SEARCHED, READ].filter((pair) => {
            const shown = recent.filter((one) =>
              one.pairs?.some((x) => x.lookupTarget === pair.lookupTarget),
            );

            return (
              recent.length >= RULE.evidence.runs &&
              new Set(recent.map((r) => r.taskId.value)).size >=
                RULE.evidence.tasks &&
              new Set(shown.map((r) => r.taskId.value)).size >=
                RULE.evidence.tasks &&
              (shown.length / recent.length) * 100 >= WASTED_ORDER_SHARE_PERCENT
            );
          });
          const found = findingsOf(each);

          expect(found.map((one) => one.subject ?? '').sort(byText)).toEqual(
            expected.map(wastedLookupKeyOf).sort(byText),
          );
          expect(findingsOf([...each].reverse())).toEqual(found);
        },
      ),
    );
  });
});

describe('the wasted lookups of a run', () => {
  const digestOf = (
    attempt: number,
    pairs: readonly WastedLookup[] | null,
  ): RunDigest =>
    RunDigest.of({
      runId: RunId.of('run_1'),
      attempt,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of('task_1'),
      recordedAt: NOW,
      state: pairs ? 'digested' : 'unreadable',
      shape: DIGEST_SHAPE,
      failures: [],
      droppedKinds: 0,
      loops: [],
      droppedLoopKinds: 0,
      setup: null,
      earlyReads: pairs
        ? { reads: [], droppedReads: 0, changed: true, calls: 0, cost: null }
        : null,
      wastedLookups: pairs ? { pairs, droppedPairs: 0 } : null,
      digestedAt: NOW,
    });

  it('keeps the pair of the first attempt that shows it, so its steps, calls, cost and example come from one pass', () => {
    const retried = {
      ...SEARCHED,
      calls: 3,
      lookupStep: 50,
      laterStep: 60,
      cost: null,
    };

    expect(
      runWastedLookupsOf([
        digestOf(2, [retried]),
        digestOf(1, [SEARCHED, READ]),
        digestOf(3, null),
      ]),
    ).toEqual([SEARCHED, READ]);
    expect(
      runWastedLookupsOf([digestOf(1, [READ]), digestOf(2, [retried])]),
    ).toEqual([READ, retried]);
    expect(runWastedLookupsOf([digestOf(1, null)])).toBeNull();
  });

  it('reads a run only once every attempt has a digest of the shape with wasted lookups, and keeps its agent config', () => {
    const recorded = (shape: number) => ({
      runs: [
        {
          runId: RunId.of('run_1'),
          taskId: TaskId.of('task_1'),
          beganAt: NOW,
          agentFingerprint: NEW_AGENT,
          attempts: [1],
          digests: [
            RunDigest.of({
              ...digestOf(1, null),
              state: 'digested',
              shape,
              earlyReads:
                shape >= DIGEST_PART_SHAPES.earlyReads
                  ? {
                      reads: [],
                      droppedReads: 0,
                      changed: true,
                      calls: 0,
                      cost: null,
                    }
                  : null,
              wastedLookups:
                shape >= DIGEST_PART_SHAPES.wastedLookups
                  ? { pairs: [SEARCHED], droppedPairs: 0 }
                  : null,
            }),
          ],
        },
      ],
      cut: null,
    });
    const since = hoursAgo(24);

    expect(
      wastedLookupsReadOf(recorded(DIGEST_PART_SHAPES.earlyReads), since),
    ).toEqual({ kind: 'undigested' });
    expect(wastedLookupsReadOf(recorded(DIGEST_SHAPE), since)).toEqual({
      kind: 'read',
      runs: [
        {
          runId: RunId.of('run_1'),
          taskId: TaskId.of('task_1'),
          beganAt: NOW,
          agentFingerprint: NEW_AGENT,
          pairs: [SEARCHED],
        },
      ],
    });
  });

  it('reads back to the oldest fix it settles, or 14 days', () => {
    const fixed = hoursAgo(24 * 20);

    expect(wastedLookupsReadSince(NOW, [])).toEqual(
      new Date(NOW.getTime() - WASTED_ORDER_RECENT_WITHIN_MS),
    );
    expect(wastedLookupsReadSince(NOW, [fixed, hoursAgo(1)])).toEqual(fixed);
  });
});

describe('settling a wasted order', () => {
  const FIXED = hoursAgo(24 * 10);

  const [FINDING] = findingsOf(runs(20, () => [SEARCHED]));

  const settled = (each: readonly RunWastedLookups[], now = NOW) =>
    wastedOrderSettling({
      station: STATION,
      finding: FINDING,
      read: read(each),
      progress: { runs: 0, tasks: null, waitingFor: 'runs-on-new-config' },
      fixingSince: FIXED,
      now,
    });

  const afterFix = (
    count: number,
    pairs: (index: number) => readonly WastedLookup[] | null,
    agent: string | null = NEW_AGENT,
  ) => runs(count, pairs, (index) => hoursAfter(FIXED, index + 1), agent);

  it('resolves when under half of the first 10 runs on a new station config show the pair', () => {
    expect(
      settled(afterFix(10, (index) => (index < 4 ? [SEARCHED] : []))),
    ).toEqual({ kind: 'under' });
  });

  it('opens again when half or more of them still show it, with a finding on those runs', () => {
    const settling = settled(
      afterFix(12, (index) => (index < 5 ? [SEARCHED] : [])),
    );

    expect(settling).toMatchObject({
      kind: 'over',
      finding: {
        subject: wastedLookupKeyOf(SEARCHED),
        runs: 10,
        measure: { value: 50, threshold: 50 },
        agentFingerprint: NEW_AGENT,
      },
    });
  });

  it('counts only runs on a config other than the one the finding saw, and only other pairs do not count', () => {
    const oldConfig = afterFix(20, () => [], OLD_AGENT);
    const otherPair = afterFix(6, () => [READ]);

    expect(settled([...oldConfig, ...otherPair])).toEqual({
      kind: 'waiting',
      progress: { runs: 6, tasks: null, waitingFor: 'runs-on-new-config' },
    });
    expect(
      settled([...oldConfig, ...otherPair, ...afterFix(4, () => [SEARCHED])]),
    ).toEqual({ kind: 'under' });
  });

  it('counts every run after the fix when the finding saw no agent config', () => {
    const unconfigured = wastedOrderSettling({
      station: STATION,
      finding: findingsOf(runs(20, () => [SEARCHED], undefined, null))[0],
      read: read(afterFix(10, () => [], null)),
      progress: { runs: 0, tasks: null, waitingFor: 'runs' },
      fixingSince: FIXED,
      now: NOW,
    });

    expect(unconfigured).toEqual({ kind: 'under' });
  });

  it('waits for another task once it has 10 runs on fewer than 3 tasks', () => {
    const oneTask = Array.from({ length: 12 }, (_, index) =>
      run([], hoursAfter(FIXED, index + 1), 'task_busy', NEW_AGENT),
    );

    expect(settled(oneTask)).toEqual({
      kind: 'waiting',
      progress: { runs: 10, tasks: null, waitingFor: 'another-task' },
    });
  });

  it(`gives up as incomparable when ${WASTED_ORDER_SETTLE_WITHIN_MS / DAY_MS} days after the fix pass without such a window, or the digests could not be read`, () => {
    const late = new Date(FIXED.getTime() + WASTED_ORDER_SETTLE_WITHIN_MS);
    const beyond = runs(
      10,
      () => [],
      (index) => hoursAfter(late, index + 1),
      NEW_AGENT,
    );

    expect(
      settled(
        afterFix(4, () => []),
        late,
      ),
    ).toEqual({
      kind: 'incomparable',
    });
    expect(settled(beyond, hoursAfter(late, 24))).toEqual({
      kind: 'incomparable',
    });
    expect(
      wastedOrderSettling({
        station: STATION,
        finding: FINDING,
        read: { kind: 'undigested' },
        progress: { runs: 2, tasks: null, waitingFor: 'runs-on-new-config' },
        fixingSince: FIXED,
        now: NOW,
      }),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 2, tasks: null, waitingFor: 'runs-on-new-config' },
    });
  });

  it('settles the same way whatever the order of the runs', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            shown: fc.boolean(),
            task: fc.constantFrom('task_a', 'task_b', 'task_c'),
            agent: fc.constantFrom(OLD_AGENT, NEW_AGENT),
            hours: fc.integer({ min: 1, max: 600 }),
          }),
          { maxLength: 30 },
        ),
        (drawn) => {
          const each = drawn.map((one, index) =>
            run(
              one.shown ? [SEARCHED] : [],
              hoursAfter(FIXED, one.hours + index / 100),
              one.task,
              one.agent,
            ),
          );

          expect(settled([...each].reverse())).toEqual(settled(each));
        },
      ),
    );
  });
});
