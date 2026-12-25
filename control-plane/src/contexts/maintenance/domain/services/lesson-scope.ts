import type {
  Lesson,
  LessonWidening,
} from '@maintenance/domain/aggregates/lesson.aggregate';
import { lessonTextOf } from '@maintenance/domain/services/lesson-text';
import { isGuidance } from '@maintenance/domain/services/team-guidance';
import {
  confidenceRank,
  LESSON_SCOPES,
  type LessonKind,
  type LessonScope,
} from '@maintenance/domain/value-objects/lesson-evidence';
import type { LessonChange } from '@maintenance/domain/value-objects/search-outcome';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { itemAt } from '@shared-kernel/domain/item-at';

// Procedure lessons are about how the agent works, so the team shares them; domain lessons are about one line's codebase or product.
const DEFAULT_SCOPES: Readonly<Record<LessonKind, LessonScope>> = {
  procedure: 'team',
  domain: 'line',
};

const CUE_LEAD = 'When runs show:';

const FILE_EXTENSION =
  /\.(md|mdx|txt|json|ya?ml|toml|ini|cfg|conf|env|lock|sh|bash|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|tsx?|jsx?|mjs|cjs|vue|svelte|css|scss|html|sql|tf|hcl|gradle|xml)$/i;

const namesAFile = (token: string): boolean =>
  FILE_EXTENSION.test(token) ||
  /^(\.{0,2}\/|~\/|https?:)/.test(token) ||
  (token.match(/\//g)?.length ?? 0) >= 2;

// A file or path other than a guidance file every station may have is the station's own, so the lesson stays at the station.
export const namesStationFile = (text: string): boolean =>
  text
    .split(/[\s`'"()[\]<>,;]+/)
    .map((each) => each.replace(/(?<![.:!?])[.:!?]+$/, ''))
    .some((each) => each.length > 0 && namesAFile(each) && !isGuidance(each));

// Usage modes with no per-run signal take their cue from the finding's summary, which names the station, its skill or its memory.
const STATION_BOUND_MODES: ReadonlySet<string> = new Set([
  'unused-skill',
  'ineffective-memory',
  'hand-off-bounce',
  'checks-after-hand-over',
  'needless-ask',
]);

const stationBound = (failureMode: string): boolean =>
  STATION_BOUND_MODES.has(failureMode);

// A lesson with no new evidence for this long drops out of briefs, and confirms nothing.
const LESSON_STALE_AFTER_MS = 90 * DAY_MS;

export const isStale = (lastEvidenceAt: Date, now: Date): boolean =>
  now.getTime() - lastEvidenceAt.getTime() > LESSON_STALE_AFTER_MS;

/** Whether what a lesson says stays true beyond the station it was learned at. */
const travels = (lesson: {
  readonly failureMode: string;
  readonly cue: string;
  readonly change: LessonChange | null;
}): boolean =>
  !stationBound(lesson.failureMode) &&
  !namesStationFile(lesson.cue) &&
  !namesStationFile(lessonTextOf(lesson.change, null, 'confounded'));

/** Where a new lesson applies: its kind's default, or its station when its text would not hold elsewhere. */
export const defaultScopeOf = (lesson: {
  readonly kind: LessonKind;
  readonly failureMode: string;
  readonly cue: string;
  readonly change: LessonChange | null;
}): LessonScope => (travels(lesson) ? DEFAULT_SCOPES[lesson.kind] : 'station');

const rankOf = (scope: LessonScope): number => LESSON_SCOPES.indexOf(scope);

const widerScopeOf = (scope: LessonScope): LessonScope | null =>
  itemAt(LESSON_SCOPES, rankOf(scope) - 1) ?? null;

export const isWider = (one: LessonScope, other: LessonScope): boolean =>
  rankOf(one) < rankOf(other);

const STOP_WORDS: ReadonlySet<string> = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'its',
  'are',
  'was',
  'were',
  'has',
  'had',
  'have',
  'not',
  'but',
  'from',
  'into',
  'onto',
  'when',
  'then',
  'than',
  'only',
  'agent',
  'run',
  'runs',
  'they',
  'their',
  'them',
]);

const stemOf = (word: string): string => {
  const stem = word.replace(/(ing|ed|es|s)$/, '');

  return stem.length >= 3 ? stem : word;
};

const wordsOf = (cue: string): ReadonlySet<string> =>
  new Set(
    cue
      .replace(CUE_LEAD, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((each) => each.length >= 3 && !STOP_WORDS.has(each))
      .map(stemOf),
  );

const SHARED_WORDS = 3;
const SHARED_SHARE = 0.5;

// Two cues name the same failure when they share at least three words and half the words of the shorter one.
const sameCue = (one: string, other: string): boolean => {
  const mine = wordsOf(one);
  const theirs = wordsOf(other);
  const shared = [...mine].filter((each) => theirs.has(each)).length;

  return (
    shared >= SHARED_WORDS &&
    shared >= SHARED_SHARE * Math.min(mine.size, theirs.size)
  );
};

// Medium confidence or more, on evidence proposers may see, and a verdict that decides something.
const confirms = (lesson: Lesson, now: Date): boolean => {
  const { visible } = lesson;

  return (
    visible !== null &&
    !isStale(visible.lastEvidenceAt, now) &&
    lesson.supersededBy === null &&
    confidenceRank(visible.confidence) >= confidenceRank('medium') &&
    visible.verdict !== 'confounded' &&
    visible.verdict !== 'inconclusive' &&
    travels(lesson)
  );
};

/** Whether two lessons teach the same thing about the same failure: same kind, failure mode, component and proposer-visible verdict, and cues naming the same failure. */
export const echoes = (one: Lesson, other: Lesson): boolean =>
  one.kind === other.kind &&
  one.failureMode === other.failureMode &&
  one.component === other.component &&
  one.visible?.verdict === other.visible?.verdict &&
  one.visible !== null &&
  sameCue(one.cue, other.cue);

// The place a lesson was learned at, at one scope.
const placeAt = (lesson: Lesson, scope: LessonScope): string | null => {
  switch (scope) {
    case 'workspace':
      return lesson.workspaceId.value;
    case 'team':
      return lesson.teamId.value;
    case 'line':
      return lesson.lineId.value;
    case 'station':
      return lesson.stationId?.value ?? null;
  }
};

const PLACES: Readonly<Record<LessonScope, string>> = {
  workspace: 'workspaces',
  team: 'teams',
  line: 'lines',
  station: 'stations',
};

/**
 * One step wider for a lesson confirmed independently elsewhere: a lesson of another pattern, at the same scope but
 * learned at another place within the wider one, teaches the same with medium confidence or more. Null when it stays, or
 * when a wider lesson already teaches the same where it applies.
 */
export const wideningOf = (
  lesson: Lesson,
  peers: readonly Lesson[],
  now: Date,
): LessonWidening | null => {
  const to = widerScopeOf(lesson.scope);
  const here = placeAt(lesson, lesson.scope);

  if (to === null || here === null || !confirms(lesson, now)) {
    return null;
  }

  const covered = peers.some(
    (each) =>
      isWider(each.scope, lesson.scope) &&
      placeAt(each, each.scope) === placeAt(lesson, each.scope) &&
      echoes(each, lesson) &&
      confirms(each, now),
  );

  if (covered) {
    return null;
  }

  const within = placeAt(lesson, to);
  const confirming = peers.filter(
    (each) =>
      !each.id.equals(lesson.id) &&
      each.scope === lesson.scope &&
      placeAt(each, to) === within &&
      echoes(each, lesson) &&
      confirms(each, now) &&
      !(lesson.patternId && each.patternId?.equals(lesson.patternId)) &&
      placeAt(each, lesson.scope) !== here,
  );
  const places = new Set([
    here,
    ...confirming.map((each) => placeAt(each, lesson.scope)),
  ]);

  if (places.size < 2) {
    return null;
  }

  return {
    from: lesson.scope,
    to,
    at: now,
    confirmedBy: confirming.map((each) => each.id),
    note: `Widened from its ${lesson.scope} to its ${to}: ${places.size} ${PLACES[lesson.scope]} learned the same independently.`,
  };
};
