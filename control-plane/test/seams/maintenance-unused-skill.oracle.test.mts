// When a skill or tool that a station gives its runs is never used, and when a fix of that worked.
//
//   30 runs in a row had it and none read it  // → found
//   after a fix, one run reads it             // → under
import {
  unusedSkillFindings,
  unusedSkillSettling,
} from '@maintenance/domain/services/usage-detectors/unused-skill';
import { settleScopeOf } from '@maintenance/domain/services/usage-detectors/usage-detection';
import type { ConfigPart } from '@maintenance/domain/value-objects/config-part';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { oracleProperty } from '@tanstack/oracles';

import { noting } from './histories';
import {
  blocksOf,
  DAY_MS,
  isAfterFix,
  kindsIn,
  MINUTE_MS,
  NOW,
  saidInAnyOrder,
  settled,
  STATION,
  told,
  usageRun,
} from './usage-runs.mjs';

const PART_KINDS = ['skill', 'tool'] as const;

type PartKind = ConfigPart['kind'];

// Of the part in question: a run that had it and left it, that had and used it, that did not have it, or that had it with its use not known. Each run has and uses another part too.
const HAD = {
  unused: { has: true, uses: false },
  used: { has: true, uses: true },
  'without it': { has: false, uses: false },
  'use not known': { has: true, uses: null },
} as const;

type Kind = keyof typeof HAD;

const KINDS = [
  'unused',
  'used',
  'without it',
  'use not known',
] as const satisfies readonly Kind[];

const changeOf = (kind: Kind, part: PartKind): Partial<UsageRun> => {
  const { has, uses } = HAD[kind];
  const had = has ? ['zeta', 'other'] : ['other'];
  const used = uses === null ? null : uses ? ['other', 'zeta'] : ['other'];

  return part === 'skill'
    ? { skills: had, skillsRead: used, toolsUsed: null }
    : { tools: had, toolsUsed: used, skillsRead: null };
};

const said = (finding: UsageFinding) => ({
  about: finding.about,
  inARow: finding.measure.value,
  limit: finding.measure.threshold,
  afterFix: isAfterFix(finding),
  runs: finding.runs,
  tasks: finding.tasks,
});

const TASKS = [1, 2] as const;

oracleProperty({
  id: 'maintenance-unused-skill',
  law: {
    statement:
      'A skill or tool is unused when the latest runs in a row, 30 or more on 2 or more tasks, all had it and none used it. Only the last 60 runs are read, and a run whose uses are not known is passed over.',
    authority:
      "unused-skill.ts, in its finding: 'The last … runs at … had the skill …, and none of them read it. The limit is 30 runs in a row on 2 tasks.' unused-skill.spec.ts: 'finds nothing for a skill the newest run no longer has', 'skips a run whose reads are not known, without counting it', and 'reads the last 60 runs at most'.",
    limits:
      'One unused skill or tool: unused-skill.spec.ts covers the order of several.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#unusedSkillFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#findingsOfKind',
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#unusedStreakOf',
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#meetsEvidence',
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#useKnown',
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#unusedOn',
  ],
  histories: blocksOf(KINDS, [1, 29, 31], 3).flatMap((blocks) =>
    PART_KINDS.flatMap((part) =>
      TASKS.filter((tasks) => tasks === 2 || part === 'skill').map((tasks) => ({
        blocks,
        part,
        tasks,
      })),
    ),
  ),
  label: ({ blocks, part, tasks }) =>
    `${part}: ${told(blocks)}; ${tasks} tasks`,
  resolve: (history) => history,
  model: ({ blocks, part, tasks }) => {
    const known = kindsIn(blocks).filter((kind) => kind !== 'use not known');
    const others = known.filter((kind) => kind !== 'unused');
    const lastOther = others[others.length - 1];
    const inARow = Math.min(
      60,
      others.length === 0
        ? known.length
        : known.length - 1 - known.lastIndexOf(lastOther),
    );

    return inARow >= 30 && tasks === 2
      ? [
          {
            about: { kind: part, name: 'zeta' },
            inARow,
            limit: 30,
            afterFix: false,
            runs: inARow,
            tasks: 2,
          },
        ]
      : [];
  },
  driver: noting(({ blocks, part, tasks }, observe) => {
    const kinds = kindsIn(blocks);
    const runs = kinds.map((kind, index) =>
      usageRun(
        index,
        `task_${index % tasks}`,
        new Date(NOW.getTime() - (kinds.length - index) * MINUTE_MS),
        changeOf(kind, part),
      ),
    );
    const saidOf = (given: readonly UsageRun[]) =>
      unusedSkillFindings({ station: STATION, runs: given }).map(said);

    observe('said', saidOf(runs));
    observe('reverse', saidOf([...runs].reverse()));
  }),
  ...saidInAnyOrder('30 runs in a row that had it and left it'),
});

const FIXED_AT = new Date(NOW.getTime() - 20 * DAY_MS);

const FIXED_KINDS = [
  ...KINDS,
  'unused, on the old config',
  'used, on no known config',
] as const;

type FixedKind = (typeof FIXED_KINDS)[number];

const DAYS_SINCE_FIX = [13, 14] as const;
const FOUND_ON = ['config_old', null] as const;
const SECOND_TASK = ['every other run', 'the last run'] as const;

const isSecond = (
  index: number,
  count: number,
  second: (typeof SECOND_TASK)[number],
): boolean =>
  second === 'every other run' ? index % 2 === 1 : index === count - 1;

oracleProperty({
  id: 'maintenance-unused-skill-settling',
  law: {
    statement:
      'A fix of an unused skill or tool worked as soon as a run that counts used it or no longer had it, and did not once 30 or more in a row on 2 or more tasks still left it. Until 14 days after the fix only runs on another agent config count, then every run does. Where the config it was found on is not known, no run counts until then.',
    authority:
      "usage-detection.ts: 'until a run on another config than the one the pattern was found on, only such runs count …', and unused-skill.ts, in its finding: 'After the fix, … runs in a row at … still had the skill …, and none of them read it. The limit is 30 runs in a row on 2 tasks.' The generated test it replaces: 'opens again only with a finding that meets the evidence minimum, after the fix'.",
    limits: 'A fix that was a config change of the station has its own scope.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#unusedSkillSettling',
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#progressOf',
    'src/contexts/maintenance/domain/services/usage-detectors/unused-skill.ts#partOf',
  ],
  histories: blocksOf(FIXED_KINDS, [1, 29], 3).flatMap((blocks) =>
    DAYS_SINCE_FIX.flatMap((days) =>
      SECOND_TASK.flatMap((secondTask) =>
        PART_KINDS.filter(
          (part) => part === 'skill' || secondTask === 'every other run',
        ).flatMap((part) =>
          FOUND_ON.filter(
            (foundOn) =>
              foundOn !== null ||
              (part === 'skill' && secondTask === 'every other run'),
          ).map((foundOn) => ({ blocks, days, secondTask, part, foundOn })),
        ),
      ),
    ),
  ),
  label: ({ blocks, days, secondTask, part, foundOn }) =>
    `${part}: ${told(blocks)}; ${days} days after the fix, ${secondTask} on the second task, found on ${foundOn ?? 'no known config'}`,
  resolve: (history) => history,
  model: ({ blocks, days, secondTask, part, foundOn }) => {
    // No run can be told to be on another config.
    if (foundOn === null && days < 14) {
      return { kind: 'waiting', runs: 0, for: 'time' };
    }

    const kinds = kindsIn(blocks);
    const tasks = new Set<boolean>();
    let left = 0;

    for (const [index, kind] of kinds.entries()) {
      const counts =
        kind !== 'use not known' && (days >= 14 || !kind.includes('config'));

      if (counts && !kind.startsWith('unused')) {
        return { kind: 'under' };
      }

      if (counts) {
        left += 1;
        tasks.add(isSecond(index, kinds.length, secondTask));
      }

      if (left >= 30 && tasks.size === 2) {
        return {
          kind: 'over',
          about: { kind: part, name: 'zeta' },
          inARow: left,
          limit: 30,
          afterFix: true,
          runs: left,
          tasks: 2,
        };
      }
    }

    if (left >= 30) {
      return { kind: 'waiting', runs: 30, for: 'another-task' };
    }

    return {
      kind: 'waiting',
      runs: left,
      for: days >= 14 ? 'runs' : 'runs-on-new-config',
    };
  },
  driver: noting(({ blocks, days, secondTask, part, foundOn }, observe) => {
    const kinds: readonly FixedKind[] = kindsIn(blocks);
    const runs = kinds.map((kind, index) => {
      const had = KINDS.find((each) => kind.split(',')[0] === each);

      return usageRun(
        index,
        isSecond(index, kinds.length, secondTask) ? 'task_2' : 'task_1',
        new Date(FIXED_AT.getTime() + (index + 1) * MINUTE_MS),
        {
          ...changeOf(had ?? 'unused', part),
          agentFingerprint:
            kind === 'unused, on the old config'
              ? 'config_old'
              : kind === 'used, on no known config'
                ? null
                : 'config_new',
        },
      );
    });
    const [finding] = unusedSkillFindings({
      station: STATION,
      runs: Array.from({ length: 30 }, (_, index) =>
        usageRun(
          100 + index,
          `task_${index % 2}`,
          new Date(FIXED_AT.getTime() - (index + 1) * MINUTE_MS),
          { ...changeOf('unused', part), agentFingerprint: foundOn },
        ),
      ),
    });
    const scope = settleScopeOf({
      window: USAGE_DETECTOR_RULES['unused-skill'].settle,
      finding,
      fixingSince: FIXED_AT,
      now: new Date(FIXED_AT.getTime() + days * DAY_MS),
      configChange: null,
    });
    const saidOf = (afterFix: readonly UsageRun[]) =>
      settled(
        unusedSkillSettling({ station: STATION, afterFix, finding, scope }),
        said,
      );

    observe('said', saidOf(runs));
    observe('reverse', saidOf([...runs].reverse()));
  }),
  ...saidInAnyOrder('one use settles it, 30 in a row without one do not'),
});
