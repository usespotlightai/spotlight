export const LESSON_SCOPES = ['workspace', 'team', 'line', 'station'] as const;

export type LessonScope = (typeof LESSON_SCOPES)[number];

// Procedure and tools apply team-wide at first; domain and conventions to a line. Either widens on evidence from elsewhere.
export const LESSON_KINDS = ['procedure', 'domain'] as const;

export type LessonKind = (typeof LESSON_KINDS)[number];

export const LESSON_COMPONENTS = [
  'hook',
  'script',
  'skill',
  'prompt',
  'memory',
  'tools',
  'model',
  'decisions',
] as const;

export type LessonComponent = (typeof LESSON_COMPONENTS)[number];

export const LESSON_VERDICTS = [
  'confounded',
  'inconclusive',
  'helped',
  'no-effect',
  'hurt',
] as const;

export type LessonVerdict = (typeof LESSON_VERDICTS)[number];

export const LESSON_CONFIDENCES = ['low', 'medium', 'high'] as const;

export type LessonConfidence = (typeof LESSON_CONFIDENCES)[number];

// Where a piece of evidence came from, in the order the funnel reaches it.
export const LESSON_SOURCES = [
  'seed',
  'screen',
  'gate',
  'pick',
  'pull-request',
  'merge',
  'before-after',
  'canary',
  'revert',
  'recurrence',
] as const;

export type LessonSource = (typeof LESSON_SOURCES)[number];

export interface LessonEvidence {
  readonly source: LessonSource;
  readonly ref: string;
  readonly at: Date;
  // False for anything drawn from the gate's tasks or results, which proposers never see.
  readonly proposerVisible: boolean;
  // What it says about the change; null for a note, such as why a person closed the pull request.
  readonly finding: LessonVerdict | null;
  readonly note: string;
  // A canary's own confidence in its verdict; high when it does not say, as before canaries could pass at medium.
  readonly confidence?: LessonConfidence;
}

const RANK: Readonly<Record<LessonConfidence, number>> = {
  low: 1,
  medium: 2,
  high: 3,
};

export const confidenceRank = (confidence: LessonConfidence): number =>
  RANK[confidence];

// Only a canary gives high, at its own confidence; a canary that ended unclear is medium, other evidence that leaves the question open low.
const weightOf = (evidence: LessonEvidence): LessonConfidence | null => {
  if (evidence.finding === null) {
    return null;
  }
  if (evidence.source === 'canary') {
    return (
      evidence.confidence ??
      (evidence.finding === 'inconclusive' ? 'medium' : 'high')
    );
  }

  return evidence.finding === 'inconclusive' ? 'low' : 'medium';
};

export interface LessonReading {
  readonly verdict: LessonVerdict;
  readonly confidence: LessonConfidence;
  readonly decidedBy: LessonEvidence | null;
}

/** The verdict of the strongest evidence, the newest among equals; confounded and low when nothing decides. */
export const readingOf = (
  evidence: readonly LessonEvidence[],
): LessonReading => {
  let decidedBy: LessonEvidence | null = null;
  let weight = 0;

  for (const each of evidence) {
    const rank = weightOf(each);

    if (
      rank !== null &&
      (RANK[rank] > weight ||
        (RANK[rank] === weight &&
          decidedBy !== null &&
          each.at.getTime() >= decidedBy.at.getTime()))
    ) {
      decidedBy = each;
      weight = RANK[rank];
    }
  }

  if (decidedBy === null || decidedBy.finding === null) {
    return { verdict: 'confounded', confidence: 'low', decidedBy: null };
  }

  const verdict = decidedBy.finding;
  const confidence = weightOf(decidedBy) ?? 'low';

  return {
    verdict,
    confidence: verdict === 'confounded' ? 'low' : confidence,
    decidedBy,
  };
};
