import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  unusedSkillFindings,
  unusedSkillRemoved,
  unusedSkillSettling,
} from '@maintenance/domain/services/usage-detectors/unused-skill';
import {
  settledOnLiveConfig,
  settleScopeOf,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import { USAGE_DETECTIONS } from '@maintenance/domain/services/usage-detectors/usage-detections';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

const SKILL = 'our-migrations';

let made = 0;

const run = (hoursAgo: number, change: Partial<UsageRun> = {}): UsageRun => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(`task_${made % 4}`),
    beganAt: new Date(NOW.getTime() - hoursAgo * HOUR_MS),
    succeeded: true,
    cost: { amount: 0.3, currency: 'USD' },
    tokens: { input: 1_000, output: 100, cacheRead: 0, cacheWrite: 0 },
    context: null,
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    agentFingerprint: 'config_old',
    skills: [SKILL, 'grafana'],
    skillsRead: ['grafana'],
    tools: [],
    toolsUsed: [],
    memories: { briefed: [], duringRun: [] },
    ...change,
  };
};

const unread = (count: number, change: Partial<UsageRun> = {}): UsageRun[] =>
  Array.from({ length: count }, (_, index) => run(count - index, change));

const found = (runs: readonly UsageRun[]) =>
  unusedSkillFindings({ station: STATION, runs });

const unused = (count = 34): UsageFinding => {
  const finding = itemAt(found(unread(count)), 0);

  if (!finding) {
    throw new Error('every run read the skill');
  }

  return finding;
};

const shownOf = (paragraph: ProseParagraph | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the unused skill detector', () => {
  it('reads as the runs that had the skill and did not read it, against the limit', () => {
    const { prose } = unused();

    expect(prose?.headline).toBe(
      'Implementation runs do not read the our-migrations skill',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'The last 34 runs at Implementation had the skill our-migrations, and none of them read it. The limit is 30 runs in a row on 2 tasks.',
    );
    expect(shownOf(prose?.paragraphs[1])).toBe(
      '34 of these 34 runs succeeded without it.',
    );
    expect(prose?.proposal).toBeNull();
  });

  it('finds a skill that 30 or more runs in a row up to the newest had and none of them read', () => {
    const finding = unused();

    expect(finding.key).toBe('usage:unused-skill:station_build:our-migrations');
    expect(finding.subject).toBe(SKILL);
    expect(finding.summary).toBe(
      'Implementation had the skill our-migrations on 34 runs in a row, and none of them read it',
    );
    expect(finding.measure).toEqual({
      value: 34,
      threshold: 30,
      unit: 'runs with the skill and no read of it',
      currency: null,
    });
    expect(finding).toMatchObject({
      runs: 34,
      tasks: 4,
      agentFingerprint: 'config_old',
    });
    expect(finding.facts).toEqual([
      { label: 'Skill', value: SKILL },
      { label: 'Runs with the skill', value: '34' },
      { label: 'Runs that read it', value: '0 of 34' },
    ]);
    expect(finding.examples).toHaveLength(3);
  });

  it('finds nothing on fewer than 30 runs, or on runs of one task', () => {
    expect(found(unread(29))).toEqual([]);
    expect(found(unread(40, { taskId: TaskId.of('task_only') }))).toEqual([]);
  });

  it('counts only the runs after the last one that read the skill', () => {
    const runs = [
      ...unread(20).map((each) => ({ ...each, beganAt: new Date(0) })),
      run(100, { skillsRead: [SKILL] }),
      ...unread(31),
    ];

    expect(found(runs).map((each) => each.runs)).toEqual([31]);
    expect(found([...runs.slice(0, 21), ...unread(29)])).toEqual([]);
  });

  it('counts only the runs since the skill was added', () => {
    const before = unread(20, { skills: ['grafana'] }).map((each) => ({
      ...each,
      beganAt: new Date(each.beganAt.getTime() - 100 * HOUR_MS),
    }));

    expect(found([...before, ...unread(29)])).toEqual([]);
    expect(found([...before, ...unread(30)]).map((each) => each.runs)).toEqual([
      30,
    ]);
  });

  it('finds nothing for a skill the newest run no longer has', () => {
    expect(found([...unread(40), run(0, { skills: ['grafana'] })])).toEqual([]);
  });

  it('skips a run whose reads are not known, without counting it', () => {
    const runs = [...unread(29), run(0.5, { skillsRead: null })];

    expect(found(runs)).toEqual([]);
    expect(found([...runs, run(0)]).map((each) => each.runs)).toEqual([30]);
  });

  it('makes one finding for each unused skill, in name order', () => {
    const runs = unread(30, { skills: ['zeta', SKILL], skillsRead: [] });

    expect(found(runs).map((each) => each.subject)).toEqual([SKILL, 'zeta']);
  });

  it('reads the last 60 runs at most, so a finding never measures more than twice its threshold', () => {
    expect(found(unread(90)).map((each) => each.measure.value)).toEqual([60]);
  });

  it('gives the same finding for the same runs in any order, and keeps to its evidence minimum and bound', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            has: fc.boolean(),
            read: fc.option(fc.boolean(), { nil: null }),
            task: fc.integer({ min: 0, max: 2 }),
          }),
          { maxLength: 90 },
        ),
        (shapes) => {
          const runs = shapes.map((shape, index) =>
            run(shapes.length - index, {
              taskId: TaskId.of(`task_${shape.task}`),
              skills: shape.has ? [SKILL] : [],
              skillsRead:
                shape.read === null ? null : shape.read ? [SKILL] : [],
            }),
          );
          const findings = found(runs);
          const again = found([...runs].reverse());

          return (
            findings.length === again.length &&
            findings.every(
              (each, index) =>
                each.equals(itemAt(again, index) ?? each) &&
                each.runs === each.measure.value &&
                each.runs >= 30 &&
                each.runs <= 60 &&
                each.tasks >= 2,
            )
          );
        },
      ),
    );
  });
});

describe('a skill removed from the station', () => {
  it('is removed once the newest run no longer has it, whether its reads are known or not', () => {
    const finding = unused();
    const removed = (newest: UsageRun) =>
      unusedSkillRemoved({ finding, newest });

    expect(removed(run(0))).toBe(false);
    expect(removed(run(0, { skills: ['grafana'] }))).toBe(true);
    expect(removed(run(0, { skills: ['grafana'], skillsRead: null }))).toBe(
      true,
    );
    expect(removed(run(0, { skillsRead: null }))).toBe(false);
  });
});

describe('settling an unused skill after its fix', () => {
  const FIXED = new Date(NOW.getTime() - 24 * HOUR_MS);

  const scopeOf = (finding: UsageFinding, now = NOW) =>
    settleScopeOf({
      window: USAGE_DETECTOR_RULES['unused-skill'].settle,
      finding,
      fixingSince: FIXED,
      now,
      configChange: null,
    });

  const settled = (afterFix: readonly UsageRun[], scope = scopeOf(unused())) =>
    unusedSkillSettling({
      station: STATION,
      afterFix,
      finding: unused(),
      scope,
    });

  const onNewConfig = (count: number, change: Partial<UsageRun> = {}) =>
    unread(count, { agentFingerprint: 'config_new', ...change });

  it('resolves once a run on a new config no longer has the skill', () => {
    expect(settled(onNewConfig(1, { skills: ['grafana'] }))).toEqual({
      kind: 'under',
    });
  });

  it('resolves once a run on a new config reads the skill', () => {
    expect(
      settled([
        ...onNewConfig(5),
        run(0, { agentFingerprint: 'config_new', skillsRead: [SKILL] }),
      ]),
    ).toEqual({ kind: 'under' });
  });

  it('waits for 30 runs on a new config that keep the skill unread, and says how many it has', () => {
    expect(settled(onNewConfig(29))).toEqual({
      kind: 'waiting',
      progress: { runs: 29, tasks: null, waitingFor: 'runs-on-new-config' },
    });
  });

  it('opens again on 30 runs after the fix that still have the skill and do not read it', () => {
    const settling = settled(onNewConfig(30));

    expect(settling.kind).toBe('over');
    expect(settling.kind === 'over' && settling.finding).toMatchObject({
      key: 'usage:unused-skill:station_build:our-migrations',
      summary:
        'Implementation still had the skill our-migrations on 30 runs in a row after the fix, and none of them read it',
      runs: 30,
      agentFingerprint: 'config_new',
    });
  });

  it('counts no run still on the config it was found on, nor a run of an unknown config or with reads not known', () => {
    const old = unread(40, { skills: ['grafana'] });
    const unknown = unread(40, { agentFingerprint: null, skills: [] });
    const unknownReads = onNewConfig(40, { skillsRead: null });

    expect(settled([...old, ...unknown, ...unknownReads])).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: null, waitingFor: 'runs-on-new-config' },
    });
  });

  it('waits for another task when 30 or more runs after the fix come from one task', () => {
    expect(
      settled(onNewConfig(40, { taskId: TaskId.of('task_only') })),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 30, tasks: null, waitingFor: 'another-task' },
    });
  });

  it('counts the runs of any config once the fix is older than the bound', () => {
    const scope = scopeOf(unused(), new Date(FIXED.getTime() + 14 * DAY_MS));

    expect(scope).toEqual({
      onAnyConfig: true,
      otherThan: null,
      notOn: null,
      after: FIXED,
    });
    expect(settled(unread(29), scope)).toEqual({
      kind: 'waiting',
      progress: { runs: 29, tasks: null, waitingFor: 'runs' },
    });
    expect(settled(unread(30), scope).kind).toBe('over');
  });

  it('never counts a run on the config it was found on when a config change fixed it until the change took effect, however long after the merge (R11-P3-50)', () => {
    const configScope = (now: Date) =>
      settleScopeOf({
        window: USAGE_DETECTOR_RULES['unused-skill'].settle,
        finding: unused(),
        fixingSince: FIXED,
        now,
        configChange: { since: null, basedOn: null, tookEffectAt: null },
      });

    for (const days of [0, 14, 60]) {
      const scope = configScope(new Date(FIXED.getTime() + days * DAY_MS));

      expect(scope).toEqual({
        onAnyConfig: false,
        otherThan: 'config_old',
        notOn: null,
        after: FIXED,
      });
      expect(settled(unread(40), scope)).toEqual({
        kind: 'waiting',
        progress: { runs: 0, tasks: null, waitingFor: 'runs-on-new-config' },
      });
      expect(
        settled(
          [...unread(40), ...onNewConfig(1, { skills: ['grafana'] })],
          scope,
        ),
      ).toEqual({ kind: 'under' });
    }
  });

  it('counts every run since the station took a config change, on Spotlight’s clock, but none on the config it replaced, however long after the merge (R11-P1-73)', () => {
    const since = new Date(FIXED.getTime() + 20 * DAY_MS);

    for (const days of [0, 14, 60]) {
      expect(
        settleScopeOf({
          window: USAGE_DETECTOR_RULES['unused-skill'].settle,
          finding: unused(),
          fixingSince: FIXED,
          now: new Date(FIXED.getTime() + days * DAY_MS),
          configChange: {
            since,
            basedOn: 'config_based_on',
            tookEffectAt: null,
          },
        }),
      ).toEqual({
        onAnyConfig: false,
        otherThan: null,
        notOn: 'config_based_on',
        after: since,
      });
    }
  });

  it('counts the runs of any config from when a config change took effect once the bound from then passed, so a rollback to the found config counts (R11-P3-50)', () => {
    const tookEffectAt = new Date(FIXED.getTime() + 20 * DAY_MS);
    const configScope = (now: Date) =>
      settleScopeOf({
        window: USAGE_DETECTOR_RULES['unused-skill'].settle,
        finding: unused(),
        fixingSince: FIXED,
        now,
        configChange: { since: null, basedOn: null, tookEffectAt },
      });

    expect(configScope(new Date(tookEffectAt.getTime() + 13 * DAY_MS))).toEqual(
      {
        onAnyConfig: false,
        otherThan: 'config_old',
        notOn: null,
        after: FIXED,
      },
    );

    const scope = configScope(new Date(tookEffectAt.getTime() + 14 * DAY_MS));

    expect(scope).toEqual({
      onAnyConfig: true,
      otherThan: null,
      notOn: null,
      after: new Date(tookEffectAt.getTime() - 1),
    });
    expect(settled(unread(30), scope).kind).toBe('over');
  });

  it('settles on the live config when the newest run no longer has the skill, whatever runs before it still had it (R11-P3-50)', () => {
    const detection = USAGE_DETECTIONS['unused-skill'];
    const over = settled(onNewConfig(30));

    expect(over.kind).toBe('over');
    expect(
      settledOnLiveConfig({
        detection,
        settling: over,
        newest: run(0, { skills: ['grafana'] }),
      }),
    ).toEqual({ kind: 'under' });
    expect(
      settledOnLiveConfig({ detection, settling: over, newest: run(0) }),
    ).toBe(over);
    expect(
      settledOnLiveConfig({ detection, settling: over, newest: undefined }),
    ).toBe(over);
  });

  it('waits for the bound when the finding names no config', () => {
    const finding = UsageFinding.of({ ...unused(), agentFingerprint: null });

    expect(scopeOf(finding)).toBeNull();
    expect(
      unusedSkillSettling({
        station: STATION,
        afterFix: onNewConfig(30),
        finding,
        scope: null,
      }),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: null, waitingFor: 'time' },
    });
  });

  it('opens again only with a finding that meets the evidence minimum, after the fix', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            has: fc.boolean(),
            read: fc.boolean(),
            task: fc.integer({ min: 0, max: 1 }),
          }),
          { maxLength: 70 },
        ),
        (shapes) => {
          const afterFix = shapes.map((shape, index) =>
            run(-index - 1, {
              agentFingerprint: 'config_new',
              taskId: TaskId.of(`task_${shape.task}`),
              skills: shape.has ? [SKILL] : [],
              skillsRead: shape.read ? [SKILL] : [],
            }),
          );
          const settling = settled(afterFix);

          return (
            settling.kind !== 'over' ||
            (settling.finding.runs >= 30 &&
              settling.finding.tasks >= 2 &&
              settling.finding.from.getTime() > FIXED.getTime())
          );
        },
      ),
    );
  });
});

describe('an unused skill finding', () => {
  it('names its skill, and a cost outlier finding names none', () => {
    expect(() => UsageFinding.of({ ...unused(), subject: null })).toThrow(
      InvalidPatternError,
    );
    expect(() => UsageFinding.of({ ...unused(), subject: ' ' })).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      UsageFinding.of({ ...unused(), detector: 'cost-outlier' }),
    ).toThrow(InvalidPatternError);
  });
});

describe('the unused skill detector on a tool', () => {
  const TOOL = 'checks';

  const uncalled = (count: number, change: Partial<UsageRun> = {}) =>
    unread(count, {
      skillsRead: [SKILL, 'grafana'],
      tools: [TOOL, 'pull-request'],
      toolsUsed: ['pull-request'],
      ...change,
    });

  const toolFinding = (runs: readonly UsageRun[]) =>
    found(runs).filter((each) => each.about?.kind === 'tool');

  it('finds a tool that 30 or more runs in a row up to the newest had and none of them called', () => {
    const [finding] = toolFinding(uncalled(34));

    expect(found(uncalled(34))).toHaveLength(1);
    expect(finding.key).toBe('usage:unused-skill:station_build:tool:checks');
    expect(finding.about).toEqual({ kind: 'tool', name: TOOL });
    expect(finding.summary).toBe(
      'Implementation had the tool checks on 34 runs in a row, and it ran in none of them (a call that was denied does not count)',
    );
    expect(finding.measure).toEqual({
      value: 34,
      threshold: 30,
      unit: 'runs with the tool where it never ran',
      currency: null,
    });
    expect(finding.facts).toEqual([
      { label: 'Tool', value: TOOL },
      { label: 'Runs with the tool', value: '34' },
      { label: 'Runs where it ran', value: '0 of 34' },
    ]);
    expect(finding.examples[0]?.note).toBe('Succeeded, did not run checks');
  });

  it('finds nothing for a tool that one run in the window called', () => {
    const runs = uncalled(40);
    const once = runs.map((each, index) =>
      index === 20 ? { ...each, toolsUsed: [TOOL] } : each,
    );

    expect(toolFinding(once)).toEqual([]);
    expect(
      toolFinding([
        ...uncalled(29),
        run(0, { tools: [TOOL], toolsUsed: [TOOL] }),
      ]),
    ).toEqual([]);
  });

  it('skips a run whose tool uses are not known, without counting it', () => {
    const runs = [...uncalled(29), ...uncalled(5, { toolsUsed: null })];

    expect(toolFinding(runs)).toEqual([]);
    expect(
      toolFinding([...runs, ...uncalled(1)]).map((each) => each.runs),
    ).toEqual([30]);
  });

  it('keeps a skill and a tool of the same name apart', () => {
    const runs = unread(30, {
      skills: ['review'],
      skillsRead: [],
      tools: ['review'],
      toolsUsed: [],
    });

    expect(found(runs).map((each) => each.key)).toEqual([
      'usage:unused-skill:station_build:review',
      'usage:unused-skill:station_build:tool:review',
    ]);
    expect(found(runs).map((each) => each.about)).toEqual([
      { kind: 'skill', name: 'review' },
      { kind: 'tool', name: 'review' },
    ]);
  });

  it('is removed once the newest run no longer has the tool', () => {
    const [finding] = toolFinding(uncalled(30));

    expect(
      unusedSkillRemoved({ finding, newest: run(0, { tools: [TOOL] }) }),
    ).toBe(false);
    expect(unusedSkillRemoved({ finding, newest: run(0, { tools: [] }) })).toBe(
      true,
    );
  });

  it('resolves once a run on a new config no longer has the tool or calls it, and opens again on 30 that still do not', () => {
    const [finding] = toolFinding(uncalled(34));
    const scope = {
      onAnyConfig: false,
      otherThan: 'config_old',
      notOn: null,
      after: NOW,
    };
    const settled = (afterFix: readonly UsageRun[]) =>
      unusedSkillSettling({ station: STATION, afterFix, finding, scope });
    const onNewConfig = (count: number, change: Partial<UsageRun> = {}) =>
      uncalled(count, { agentFingerprint: 'config_new', ...change });

    expect(settled(onNewConfig(1, { tools: ['pull-request'] }))).toEqual({
      kind: 'under',
    });
    expect(
      settled([...onNewConfig(3), ...onNewConfig(1, { toolsUsed: [TOOL] })]),
    ).toEqual({ kind: 'under' });
    expect(settled(onNewConfig(29))).toEqual({
      kind: 'waiting',
      progress: { runs: 29, tasks: null, waitingFor: 'runs-on-new-config' },
    });

    const again = settled(onNewConfig(30));

    expect(again.kind === 'over' && again.finding.summary).toBe(
      'Implementation still had the tool checks on 30 runs in a row after the fix, and it ran in none of them (a call that was denied does not count)',
    );
  });
});
