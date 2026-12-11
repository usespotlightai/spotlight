import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  counted,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import {
  inStartOrder,
  tasksOf,
  type UsageDetection,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import {
  type ConfigPart,
  partOfSubject,
  subjectOfPart,
} from '@maintenance/domain/value-objects/config-part';
import {
  type FindingProse,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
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

type PartKind = ConfigPart['kind'];

interface PartUse {
  readonly configured: (run: UsageRun) => readonly string[];
  readonly used: (run: UsageRun) => readonly string[] | null;
  readonly unit: string;
  readonly usedBy: string;
  readonly notUsed: string;
  readonly noneUsed: string;
  readonly unusedInHeadline: string;
  readonly noneUsedSentence: string;
}

const PART_USES: Readonly<Record<PartKind, PartUse>> = {
  skill: {
    configured: (run) => run.skills,
    used: (run) => run.skillsRead,
    unit: 'runs with the skill and no read of it',
    usedBy: 'Runs that read it',
    notUsed: 'did not read',
    noneUsed: 'none of them read it',
    unusedInHeadline: 'do not read',
    noneUsedSentence: ', and none of them read it.',
  },
  tool: {
    configured: (run) => run.tools,
    used: (run) => run.toolsUsed,
    unit: 'runs with the tool where it never ran',
    usedBy: 'Runs where it ran',
    notUsed: 'did not run',
    noneUsed: 'it ran in none of them (a call that was denied does not count)',
    unusedInHeadline: 'do not use',
    noneUsedSentence:
      ', and it ran in none of them. A call that was denied does not count.',
  },
};

const PART_KINDS: readonly PartKind[] = ['skill', 'tool'];

const LABELS: Readonly<Record<PartKind, string>> = {
  skill: 'Skill',
  tool: 'Tool',
};

interface UseKnownRun {
  readonly run: UsageRun;
  readonly configured: readonly string[];
  readonly used: readonly string[];
}

const useKnown = (runs: readonly UsageRun[], kind: PartKind): UseKnownRun[] =>
  runs.flatMap((run) => {
    const used = PART_USES[kind].used(run);

    return used === null
      ? []
      : [{ run, configured: PART_USES[kind].configured(run), used }];
  });

const unusedOn = (known: UseKnownRun, name: string): boolean =>
  known.configured.includes(name) && !known.used.includes(name);

const unusedStreakOf = (
  runs: readonly UseKnownRun[],
  name: string,
): UsageRun[] => {
  const streak: UsageRun[] = [];

  for (const each of [...runs].reverse()) {
    if (!unusedOn(each, name)) {
      break;
    }

    streak.push(each.run);
  }

  return streak.reverse();
};

const meetsEvidence = (runs: readonly UsageRun[]): boolean =>
  runs.length >= EVIDENCE.runs && tasksOf(runs) >= EVIDENCE.tasks;

const proseOf = (input: {
  station: UsageStation;
  part: ConfigPart;
  runs: readonly UsageRun[];
  afterFix: boolean;
}): FindingProse => {
  const { station, part, runs } = input;
  const use = PART_USES[part.kind];
  const accepted = runs.filter((each) => each.accepted === true).length;

  return {
    headline: `${station.name} runs ${use.unusedInHeadline} the ${part.name} ${part.kind}`,
    paragraphs: [
      [
        ...(input.afterFix
          ? [
              text('After the fix, '),
              value(runs.length),
              text(` ${plural(runs.length, 'run', 'runs')} in a row at `),
              stationPart(station),
              text(` still had the ${part.kind} `),
            ]
          : [
              text('The last '),
              value(runs.length),
              text(` ${plural(runs.length, 'run', 'runs')} at `),
              stationPart(station),
              text(` had the ${part.kind} `),
            ]),
        value(part.name),
        text(`${use.noneUsedSentence} The limit is `),
        value(EVIDENCE.runs),
        text(` ${plural(EVIDENCE.runs, 'run', 'runs')} in a row on `),
        value(EVIDENCE.tasks),
        text(` ${plural(EVIDENCE.tasks, 'task', 'tasks')}.`),
      ],
      accepted === 0
        ? [text('No run of these has an accepted label.')]
        : [
            value(accepted),
            text(
              ` of these ${counted(runs.length, 'run', 'runs')} ${plural(accepted, 'was', 'were')} accepted without it.`,
            ),
          ],
    ],
    share: null,
    proposal: null,
    examplesLead: 'Latest runs',
  };
};

const findingOf = (input: {
  station: UsageStation;
  part: ConfigPart;
  runs: readonly UsageRun[];
  afterFix: boolean;
}): UsageFinding => {
  const { station, part, runs } = input;
  const use = PART_USES[part.kind];
  const first = runs[0];
  const last = runs[runs.length - 1];
  const had = `the ${part.kind} ${part.name} on ${counted(runs.length, 'run', 'runs')} in a row`;

  return UsageFinding.found({
    detector: 'unused-skill',
    stationId: station.id,
    subject: subjectOfPart(part),
    proposal: null,
    summary: input.afterFix
      ? `${station.name} still had ${had} after the fix, and ${use.noneUsed}`
      : `${station.name} had ${had}, and ${use.noneUsed}`,
    measure: {
      value: runs.length,
      threshold: EVIDENCE.runs,
      unit: use.unit,
      currency: null,
    },
    runs: runs.length,
    tasks: tasksOf(runs),
    from: first.beganAt,
    to: last.beganAt,
    agentFingerprint: last.agentFingerprint,
    facts: [
      { label: LABELS[part.kind], value: part.name },
      {
        label: `Runs with the ${part.kind}`,
        value: String(runs.length),
      },
      { label: use.usedBy, value: `0 of ${runs.length}` },
    ],
    prose: proseOf(input),
    examples: [...runs]
      .reverse()
      .slice(0, MAX_FINDING_EXAMPLES)
      .map((each) => ({
        runId: each.runId,
        taskId: each.taskId,
        beganAt: each.beganAt,
        note: `${each.accepted ? 'Accepted' : 'Not accepted'}, ${use.notUsed} ${part.name}`,
        output: null,
        steps: [],
      })),
    namedTasks: [],
  });
};

const findingsOfKind = (
  station: UsageStation,
  ordered: readonly UsageRun[],
  kind: PartKind,
): UsageFinding[] => {
  const runs = useKnown(ordered, kind).slice(-UNUSED_SKILL_LATEST_RUNS);
  const newest = itemAt(runs, runs.length - 1);

  if (!newest) {
    return [];
  }

  return [...new Set<string>(newest.configured)]
    .sort((a, b) => a.localeCompare(b))
    .flatMap((name) => {
      const streak = unusedStreakOf(runs, name);

      return meetsEvidence(streak)
        ? [
            findingOf({
              station,
              part: { kind, name },
              runs: streak,
              afterFix: false,
            }),
          ]
        : [];
    });
};

export const unusedSkillFindings = (input: {
  station: UsageStation;
  runs: readonly UsageRun[];
}): UsageFinding[] => {
  const ordered = inStartOrder(input.runs);

  return PART_KINDS.flatMap((kind) =>
    findingsOfKind(input.station, ordered, kind),
  );
};

const partOf = (finding: UsageFinding): ConfigPart => {
  if (finding.detector !== 'unused-skill' || finding.subject === null) {
    throw new InvalidPatternError(
      'settles as an unused skill or tool only on a finding that names it',
    );
  }

  return partOfSubject(finding.subject);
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

  const part = partOf(input.finding);
  const unused: UsageRun[] = [];

  for (const each of useKnown(inStartOrder(input.afterFix), part.kind)) {
    const { run } = each;

    if (
      scope.otherThan !== null &&
      (run.agentFingerprint === null ||
        run.agentFingerprint === scope.otherThan)
    ) {
      continue;
    }

    if (!unusedOn(each, part.name)) {
      return { kind: 'under' };
    }

    unused.push(run);

    if (unused.length >= RULE.settle.runs && meetsEvidence(unused)) {
      return {
        kind: 'over',
        finding: findingOf({
          station: input.station,
          part,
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

export const unusedSkillRemoved: UsageDetection['removed'] = (input) => {
  const part = partOf(input.finding);

  return !PART_USES[part.kind].configured(input.newest).includes(part.name);
};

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
