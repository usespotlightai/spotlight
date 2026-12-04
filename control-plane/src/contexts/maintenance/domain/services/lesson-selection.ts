import type {
  Lesson,
  VisibleLesson,
} from '@maintenance/domain/aggregates/lesson.aggregate';
import { echoes, isWider } from '@maintenance/domain/services/lesson-scope';
import {
  confidenceRank,
  type LessonComponent,
  type LessonConfidence,
} from '@maintenance/domain/value-objects/lesson-evidence';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const LESSONS_IN_A_BRIEF = 5;

// A lesson with no new evidence for this long drops out of briefs.
const LESSON_STALE_AFTER_MS = 90 * DAY_MS;

// What a brief is about: a station, or a whole line when it names none, and the failure modes and components it cares most about.
export interface LessonFocus {
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId | null;
  readonly failureModes: readonly string[];
  readonly components: readonly LessonComponent[];
}

const appliesTo = (lesson: Lesson, focus: LessonFocus): boolean => {
  switch (lesson.scope) {
    case 'workspace':
      return true;
    case 'team':
      return lesson.teamId.equals(focus.teamId);
    case 'line':
      return lesson.lineId.equals(focus.lineId);
    case 'station':
      return focus.stationId === null
        ? lesson.lineId.equals(focus.lineId)
        : lesson.stationId?.equals(focus.stationId) === true;
  }
};

const relevanceOf = (lesson: Lesson, focus: LessonFocus): number =>
  (focus.failureModes.includes(lesson.failureMode) ? 4 : 0) +
  (focus.stationId !== null && lesson.stationId?.equals(focus.stationId)
    ? 2
    : 0) +
  (lesson.component !== null && focus.components.includes(lesson.component)
    ? 1
    : 0);

interface Strength {
  readonly confidence: LessonConfidence;
  readonly at: Date;
}

// Negative when one is stronger: more confident, then newer.
const stronger = (one: Strength, other: Strength): number =>
  confidenceRank(other.confidence) - confidenceRank(one.confidence) ||
  other.at.getTime() - one.at.getTime();

interface Read {
  readonly lesson: Lesson;
  readonly visible: VisibleLesson;
}

const strengthOf = ({ visible }: Read): Strength => ({
  confidence: visible.confidence,
  at: visible.lastEvidenceAt,
});

// A lesson is read through another that echoes it and is at least as strong: the wider, or at the same scope the stronger, then the older.
const readsThrough = (mine: Read, other: Read): boolean => {
  if (mine === other || !echoes(other.lesson, mine.lesson)) {
    return false;
  }

  const strength = stronger(strengthOf(other), strengthOf(mine));

  return isWider(other.lesson.scope, mine.lesson.scope)
    ? strength <= 0
    : other.lesson.scope === mine.lesson.scope &&
        (strength < 0 ||
          (strength === 0 &&
            other.lesson.createdAt.getTime() <
              mine.lesson.createdAt.getTime()));
};

/**
 * Up to five lessons for a brief, read only from the evidence a proposer may see.
 * Lessons with the same key are read as one, the strongest on that evidence, so which one shows never depends on a gate result.
 * A lesson a wider one echoes is read through the wider one.
 */
export const lessonsForBrief = (
  lessons: readonly Lesson[],
  focus: LessonFocus,
  now: Date,
): readonly VisibleLesson[] => {
  const best = new Map<string, Read>();

  for (const lesson of lessons) {
    const visible = appliesTo(lesson, focus) ? lesson.visible : null;

    if (
      !visible ||
      now.getTime() - visible.lastEvidenceAt.getTime() > LESSON_STALE_AFTER_MS
    ) {
      continue;
    }

    const read = { lesson, visible };
    const known = best.get(lesson.key);

    if (!known || stronger(strengthOf(read), strengthOf(known)) < 0) {
      best.set(lesson.key, read);
    }
  }

  const read = [...best.values()];

  return read
    .filter((mine) => !read.some((other) => readsThrough(mine, other)))
    .sort(
      (one, other) =>
        relevanceOf(other.lesson, focus) - relevanceOf(one.lesson, focus) ||
        stronger(strengthOf(one), strengthOf(other)),
    )
    .slice(0, LESSONS_IN_A_BRIEF)
    .map((each) => each.visible);
};

// A lesson no proposer may see any evidence of ranks below every other.
const visibleStrengthOf = (lesson: Lesson): Strength | null => {
  const { visible } = lesson;

  return (
    visible && { confidence: visible.confidence, at: visible.lastEvidenceAt }
  );
};

/** Lessons of one key, each pointed at the strongest of them on the evidence proposers may see; the strongest supersedes the rest and none is deleted. */
export const supersededOf = (lessons: readonly Lesson[]): readonly Lesson[] => {
  const winner = firstOf(
    [...lessons].sort((one, other) => {
      const mine = visibleStrengthOf(one);
      const theirs = visibleStrengthOf(other);

      return mine && theirs
        ? stronger(mine, theirs)
        : Number(mine === null) - Number(theirs === null);
    }),
  );

  return lessons.map((each) =>
    each.supersede(
      winner === undefined ||
        winner.visible === null ||
        each.id.equals(winner.id)
        ? null
        : winner.id,
    ),
  );
};
