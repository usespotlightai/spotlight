import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import {
  inStartOrder,
  tasksOf,
  type UsageDetection,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  UsageRun,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { itemAt } from '@shared-kernel/domain/item-at';

const RULE = USAGE_DETECTOR_RULES['unused-skill'];

const EVIDENCE = RULE.evidence;

const UNUSED_SKILL_LATEST_RUNS = EVIDENCE.runs * 2;

const UNUSED_SKILL_SETTLE_READ = {
  runs: RULE.settle.runs * 2,
  cap: RULE.settle.runs * 10,
};

interface ReadKnownRun extends UsageRun {
  readonly skillsRead: readonly string[];
}

const readKnown = (runs: readonly UsageRun[]): ReadKnownRun[] =>
  runs.flatMap((each) =>
    each.skillsRead === null ? [] : [{ ...each, skillsRead: each.skillsRead }],
  );

const unusedOn = (run: ReadKnownRun, skill: string): boolean =>
  run.skills.includes(skill) && !run.skillsRead.includes(skill);

const unusedStreakOf = (
  runs: readonly ReadKnownRun[],
  skill: string,
): ReadKnownRun[] => {
  const streak: ReadKnownRun[] = [];

  for (const each of [...runs].reverse()) {
    if (!unusedOn(each, skill)) {
      break;
    }

    streak.push(each);
  }

  return streak.reverse();
};

const meetsEvidence = (runs: readonly UsageRun[]): boolean =>
  runs.length >= EVIDENCE.runs && tasksOf(runs) >= EVIDENCE.tasks;

const findingOf = (input: {
  station: UsageStation;
  skill: string;
  runs: readonly ReadKnownRun[];
  afterFix: boolean;
}): UsageFinding => {
  const { station, skill, runs } = input;
  const first = runs[0];
  const last = runs[runs.length - 1];

  return UsageFinding.found({
    detector: 'unused-skill',
    stationId: station.id,
    subject: skill,
    proposal: null,
    summary: input.afterFix
      ? `${station.name} still had the skill ${skill} on ${counted(runs.length, 'run', 'runs')} in a row after the fix, and none of them read it`
      : `${station.name} had the skill ${skill} on ${counted(runs.length, 'run', 'runs')} in a row, and none of them read it`,
    measure: {
      value: runs.length,
      threshold: EVIDENCE.runs,
      unit: 'runs with the skill and no read of it',
      currency: null,
    },
    runs: runs.length,
    tasks: tasksOf(runs),
    from: first.beganAt,
    to: last.beganAt,
    agentFingerprint: last.agentFingerprint,
    facts: [
      { label: 'Skill', value: skill },
      { label: 'Runs with the skill', value: String(runs.length) },
      { label: 'Runs that read it', value: `0 of ${runs.length}` },
    ],
    examples: [...runs]
      .reverse()
      .slice(0, MAX_FINDING_EXAMPLES)
      .map((each) => ({
        runId: each.runId,
        taskId: each.taskId,
        beganAt: each.beganAt,
        note: `${each.accepted ? 'Accepted' : 'Not accepted'}, did not read ${skill}`,
        output: null,
        steps: [],
      })),
    namedTasks: [],
  });
};

export const unusedSkillFindings = (input: {
  station: UsageStation;
  runs: readonly UsageRun[];
}): UsageFinding[] => {
  const runs = readKnown(inStartOrder(input.runs)).slice(
    -UNUSED_SKILL_LATEST_RUNS,
  );
  const newest = itemAt(runs, runs.length - 1);

  if (!newest) {
    return [];
  }

  return [...new Set<string>(newest.skills)]
    .sort((a, b) => a.localeCompare(b))
    .flatMap((skill) => {
      const streak = unusedStreakOf(runs, skill);

      return meetsEvidence(streak)
        ? [
            findingOf({
              station: input.station,
              skill,
              runs: streak,
              afterFix: false,
            }),
          ]
        : [];
    });
};

const skillOf = (finding: UsageFinding): string => {
  if (finding.detector !== 'unused-skill' || finding.subject === null) {
    throw new InvalidPatternError(
      'settles as an unused skill only on a finding that names its skill',
    );
  }

  return finding.subject;
};

const progressOf = (
  runs: number,
  onAnyConfig: boolean,
): UsageSettlingProgress => {
  if (runs >= RULE.settle.runs) {
    return { runs: RULE.settle.runs, tasks: null, waitingFor: 'another-task' };
  }

  return {
    runs,
    tasks: null,
    waitingFor: onAnyConfig ? 'runs' : 'runs-on-new-config',
  };
};

export const unusedSkillSettling: UsageDetection['settling'] = (input) => {
  const { scope } = input;

  if (scope === null) {
    return {
      kind: 'waiting',
      progress: { runs: 0, tasks: null, waitingFor: 'time' },
    };
  }

  const skill = skillOf(input.finding);
  const unused: ReadKnownRun[] = [];

  for (const each of readKnown(inStartOrder(input.afterFix))) {
    if (
      scope.otherThan !== null &&
      (each.agentFingerprint === null ||
        each.agentFingerprint === scope.otherThan)
    ) {
      continue;
    }

    if (!unusedOn(each, skill)) {
      return { kind: 'under' };
    }

    unused.push(each);

    if (unused.length >= RULE.settle.runs && meetsEvidence(unused)) {
      return {
        kind: 'over',
        finding: findingOf({
          station: input.station,
          skill,
          runs: unused,
          afterFix: true,
        }),
      };
    }
  }

  return {
    kind: 'waiting',
    progress: progressOf(unused.length, scope.onAnyConfig),
  };
};

export const unusedSkillRemoved: UsageDetection['removed'] = (input) =>
  !input.newest.skills.includes(skillOf(input.finding));

export const unusedSkill: UsageDetection = {
  read: {
    kept: 'reads-known',
    settle: UNUSED_SKILL_SETTLE_READ,
    latest: () => UNUSED_SKILL_LATEST_RUNS,
  },
  findings: unusedSkillFindings,
  settling: unusedSkillSettling,
  removed: unusedSkillRemoved,
};
