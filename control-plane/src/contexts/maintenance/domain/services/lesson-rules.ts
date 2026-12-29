import type { LessonPlace } from '@maintenance/domain/aggregates/lesson.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { ChangeVerdict } from '@maintenance/domain/services/config-change-verdict';
import { defaultScopeOf } from '@maintenance/domain/services/lesson-scope';
import { cueOf } from '@maintenance/domain/services/lesson-text';
import { patternSignalOf } from '@maintenance/domain/services/pattern-signal';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import type {
  LessonComponent,
  LessonEvidence,
  LessonVerdict,
} from '@maintenance/domain/value-objects/lesson-evidence';
import type {
  CandidateStage,
  LessonChange,
  LessonDiff,
  SearchOutcome,
} from '@maintenance/domain/value-objects/search-outcome';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// A correction pattern's failure is the claim people keep correcting; a usage pattern's, its detector.
const CORRECTION_FAILURE_MODE = 'correction';

export const failureModeOf = (pattern: Pattern): string =>
  pattern.evidence.source === 'usage'
    ? pattern.evidence.finding.detector
    : CORRECTION_FAILURE_MODE;

// What the station searched for, learned at the station the search changed, and applying as far as its kind and text allow.
export const lessonPlaceOf = (
  pattern: Pattern,
  stationId: StationId,
  change: LessonChange | null,
): LessonPlace => {
  const signal = patternSignalOf(pattern);
  const kind = pattern.evidence.source === 'usage' ? 'procedure' : 'domain';
  const failureMode = failureModeOf(pattern);
  const cue = cueOf(
    signal.observable && signal.gate !== 'judge-stable'
      ? signal.shows
      : pattern.summary,
  );

  return {
    workspaceId: pattern.workspaceId,
    teamId: pattern.teamId,
    lineId: pattern.lineId,
    stationId,
    scope: defaultScopeOf({ kind, failureMode, cue, change }),
    kind,
    failureMode,
    cue,
    patternId: pattern.id,
  };
};

// The part of the station config a change touched, in the design's components; the first part a component names wins.
const COMPONENT_OF_PART: Readonly<Partial<Record<string, LessonComponent>>> = {
  hooks: 'hook',
  repositories: 'script',
  image: 'script',
  skills: 'skill',
  prompt: 'prompt',
  description: 'prompt',
  memories: 'memory',
  tools: 'tools',
  model: 'model',
  effort: 'model',
  harness: 'model',
  profile: 'model',
  decisions: 'decisions',
};

export const componentOf = (
  diff: readonly LessonDiff[],
): LessonComponent | null =>
  diff
    .map((each) => COMPONENT_OF_PART[each.part])
    .find((each) => each !== undefined) ?? null;

// The components a failure mode most often lives in, to rank a brief's lessons.
const COMPONENTS_OF_MODE: Readonly<Record<string, readonly LessonComponent[]>> =
  {
    'failing-tool-call': ['tools', 'prompt'],
    'retry-loop': ['prompt', 'script'],
    rediscovery: ['memory', 'skill'],
    'wasted-order': ['prompt', 'skill'],
    'context-pressure': ['prompt', 'model'],
    'slow-setup': ['script'],
    'cost-outlier': ['model', 'prompt'],
    'unused-skill': ['skill'],
    'ineffective-memory': ['memory'],
  };

export const componentsOfModes = (
  modes: readonly string[],
): readonly LessonComponent[] => [
  ...new Set(modes.flatMap((each) => COMPONENTS_OF_MODE[each] ?? [])),
];

// A revert whose reason says what the change did wrong counts against it; one for another cause tells nothing about it.
const NAMES_AN_EFFECT =
  /\b(worse|regress\w*|slower|more errors|hurt|didn'?t help|did not help|no effect|stall\w*)\b/i;

export const revertNamesEffect = (reason: string | null): boolean =>
  reason !== null && NAMES_AN_EFFECT.test(reason);

export interface LessonRecord {
  readonly change: LessonChange | null;
  readonly evidence: LessonEvidence;
}

const STAGES: Readonly<
  Record<
    CandidateStage,
    {
      readonly source: LessonEvidence['source'];
      readonly finding: LessonVerdict;
      readonly proposerVisible: boolean;
      readonly note: string;
    }
  >
> = {
  'screened-out': {
    source: 'screen',
    finding: 'inconclusive',
    proposerVisible: true,
    note: 'Dropped at the quick screen on the tasks the proposers saw, which is no evidence either way.',
  },
  'gate-failed': {
    source: 'gate',
    finding: 'inconclusive',
    proposerVisible: false,
    note: 'Not better on the held-out tasks.',
  },
  'gate-regressed': {
    source: 'gate',
    finding: 'hurt',
    proposerVisible: false,
    note: 'Better on the held-out tasks, but it broke the station’s success.',
  },
  'not-picked': {
    source: 'gate',
    finding: 'inconclusive',
    proposerVisible: false,
    note: 'Held out, and not picked.',
  },
  picked: {
    source: 'pick',
    finding: 'helped',
    proposerVisible: false,
    note: 'Passed the held-out gate and was picked.',
  },
};

const mergedNoteOf = (
  pullRequest: NonNullable<SearchOutcome['pullRequest']>,
): string => {
  switch (pullRequest.canaryRoute) {
    case 'unused-removal':
      return `Merged in ${pullRequest.ref} without a canary: it only removed skills no run used, gate (b) bounded its loss on the control tasks, and no canary could decide at the station’s volume.`;
    case 'person':
      return `Merged in ${pullRequest.ref} on a person’s judgement, without a canary: the line ran none, none could decide at the station’s volume, or its branch held another commit than the one Spotlight wrote.`;
    case 'canary':
    case null:
      return `Merged in ${pullRequest.ref}.`;
  }
};

const pullRequestRecords = (outcome: SearchOutcome): LessonRecord[] => {
  const { pullRequest } = outcome;
  const change = outcome.candidates.find(
    (each) => each.change.candidateId === pullRequest?.candidateId,
  )?.change;

  if (!pullRequest || !change || pullRequest.state === 'open') {
    return [];
  }

  const merged = pullRequest.state === 'merged';
  const vouched = merged && pullRequest.canaryRoute === 'unused-removal';
  const settled: LessonRecord = {
    change,
    evidence: {
      source: merged ? 'merge' : 'pull-request',
      ref: pullRequest.ref,
      at: pullRequest.at,
      proposerVisible: true,
      // An unused skill's removal merged on gate (b) and the hiding checks, as no canary could decide.
      finding: vouched ? 'helped' : null,
      note: merged
        ? mergedNoteOf(pullRequest)
        : (pullRequest.reason ?? `${pullRequest.ref} closed without a merge.`),
    },
  };
  const { revert } = pullRequest;

  if (pullRequest.state !== 'merged' || !revert) {
    return [settled];
  }

  const why =
    revert.reason ?? 'an apply brought back the station config from before it';

  return [
    settled,
    {
      change,
      evidence: {
        source: 'revert',
        ref: revert.by ?? `${pullRequest.ref}#reverted`,
        at: revert.at,
        proposerVisible: true,
        finding: revertNamesEffect(revert.reason) ? 'hurt' : 'confounded',
        note: `Reverted: ${why}`,
      },
    },
  ];
};

const CANARY_FINDINGS = {
  passed: 'helped',
  worse: 'hurt',
  inconclusive: 'inconclusive',
} as const;

const CANARY_NOTES = {
  passed: 'Its canary on live tasks did no worse than the live config.',
  likely:
    'Its canary on live tasks likely cut the pattern, within a margin sized to the station’s volume.',
  worse: 'Its canary on live tasks did worse than the live config.',
  inconclusive:
    'Its canary on live tasks ended before the pattern clearly went down: too few runs to tell a partial fix from none.',
} as const;

const canaryRecords = (outcome: SearchOutcome): LessonRecord[] => {
  const { canary } = outcome;
  const change = outcome.candidates.find(
    (each) => each.change.candidateId === canary?.candidateId,
  )?.change;

  if (!canary || !change || canary.result === 'other') {
    return [];
  }

  return [
    {
      change,
      evidence: {
        source: 'canary',
        ref: canary.id,
        at: canary.at,
        proposerVisible: true,
        finding: CANARY_FINDINGS[canary.result],
        note:
          canary.result === 'passed' && canary.confidence === 'medium'
            ? CANARY_NOTES.likely
            : CANARY_NOTES[canary.result],
        ...(canary.confidence === null
          ? {}
          : { confidence: canary.confidence }),
      },
    },
  ];
};

/** The evidence a search's outcome adds, as the update rules of the lessons store say: one record per candidate stage, pull request, revert and canary. */
export const lessonRecordsOf = (
  outcome: SearchOutcome,
): readonly LessonRecord[] => [
  ...(outcome.notReplayProvable === null
    ? []
    : [
        {
          change: null,
          evidence: {
            source: 'seed' as const,
            ref: outcome.searchId,
            at: outcome.endedAt,
            proposerVisible: true,
            finding: 'inconclusive' as const,
            note: outcome.notReplayProvable,
          },
        },
      ]),
  ...outcome.candidates.map(({ change, stage }) => ({
    change,
    evidence: {
      ...STAGES[stage],
      ref: outcome.searchId,
      at: outcome.endedAt,
    },
  })),
  ...pullRequestRecords(outcome),
  ...canaryRecords(outcome),
];

const BEFORE_AFTER: Readonly<
  Partial<Record<ChangeVerdict['kind'], LessonVerdict>>
> = {
  helped: 'helped',
  'no-effect': 'no-effect',
  worse: 'hurt',
  inconclusive: 'inconclusive',
};

const afterOf = ({ sinceTake, afterDays }: ChangeVerdict): string => {
  if (sinceTake) {
    return 'since the station took the change';
  }

  return afterDays === undefined
    ? 'after'
    : `in the ${counted(afterDays, 'day', 'days')} after`;
};

// A before/after comparison after the merge; confounded by whatever else changed, so it never decides more than medium.
export const beforeAfterEvidence = (
  pullRequest: string,
  verdict: ChangeVerdict,
): LessonEvidence | null => {
  // A harm watch on the station: worse may come from any other change there, and no harm is no evidence the change helped.
  const finding =
    verdict.counts !== undefined
      ? verdict.kind === 'worse'
        ? 'confounded'
        : undefined
      : BEFORE_AFTER[verdict.kind];

  return finding === undefined
    ? null
    : {
        source: 'before-after',
        ref: pullRequest,
        at: verdict.at,
        proposerVisible: true,
        finding,
        note: verdict.measured
          ? `Insights measured the station's runs before and after the merge: worse on ${verdict.measured.worseOn.join(', ')}.`
          : !(verdict.before && verdict.after)
            ? `Before and after the merge: ${verdict.kind}.`
            : verdict.counts === 'station-corrections'
              ? `Corrected runs at the station: ${verdict.before.count} in the four weeks before the merge and ${verdict.after.count} ${afterOf(verdict)} (${verdict.kind}).`
              : `The pattern came back ${verdict.before.count} times in the four weeks before the merge and ${verdict.after.count} ${afterOf(verdict)} (${verdict.kind}).`,
      };
};

export const recurrenceEvidence = (
  pullRequest: string,
  at: Date,
): LessonEvidence => ({
  source: 'recurrence',
  ref: `${pullRequest}@${at.toISOString()}`,
  at,
  proposerVisible: true,
  finding: 'no-effect',
  note: 'The pattern came back after the change merged.',
});
