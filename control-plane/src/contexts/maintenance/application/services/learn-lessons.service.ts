import type { SearchOutcomesPort } from '@maintenance/application/ports/search-outcomes.port';
import {
  Lesson,
  type LessonPlace,
} from '@maintenance/domain/aggregates/lesson.aggregate';
import type { PatternChangeJudged } from '@maintenance/domain/events/pattern-change-judged.event';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  beforeAfterEvidence,
  componentOf,
  type LessonRecord,
  lessonPlaceOf,
  lessonRecordsOf,
  recurrenceEvidence,
} from '@maintenance/domain/services/lesson-rules';
import { wideningOf } from '@maintenance/domain/services/lesson-scope';
import { supersededOf } from '@maintenance/domain/services/lesson-selection';
import type { LessonEvidence } from '@maintenance/domain/value-objects/lesson-evidence';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { SearchOutcome } from '@maintenance/domain/value-objects/search-outcome';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// The pull request a lesson's change merged in, unless it was undone since.
const mergedIn = (lesson: Lesson): string | null => {
  const merged = lesson.evidence.find((each) => each.source === 'merge');

  return merged && !lesson.evidence.some((each) => each.source === 'revert')
    ? merged.ref
    : null;
};

/** Writes what each outcome of a pattern's station search taught into the lessons store, as the store's update rules say. */
export class LearnLessons {
  constructor(
    private readonly lessons: LessonRepository,
    private readonly patterns: PatternRepository,
    private readonly outcomes: SearchOutcomesPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async searchSettled(searchId: string): Promise<void> {
    await this.learnedFrom(await this.outcomes.ofSearch(searchId));
  }

  async pullRequestSettled(pullRequestId: string): Promise<void> {
    await this.learnedFrom(await this.outcomes.ofPullRequest(pullRequestId));
  }

  async changeJudged(event: PatternChangeJudged): Promise<void> {
    const evidence = beforeAfterEvidence(event.pullRequest, event.verdict);

    if (evidence) {
      await this.addedToMerged(event.patternId, evidence, event.pullRequest);
    }
  }

  // The pattern came back after a change its search proposed merged; a pattern fixed on a task came back after that task's fix instead.
  async reopened(
    patternId: PatternId,
    fixedIn: TaskId | null,
    at: Date,
  ): Promise<void> {
    const merged = firstOf(
      (await this.lessons.ofPattern(patternId))
        .flatMap((each) => {
          const pullRequest = mergedIn(each);

          return pullRequest === null ? [] : [{ each, pullRequest }];
        })
        .sort(
          (one, other) =>
            other.each.lastEvidenceAt.getTime() -
            one.each.lastEvidenceAt.getTime(),
        ),
    );
    const pullRequest = fixedIn === null ? (merged?.pullRequest ?? null) : null;

    if (pullRequest !== null) {
      await this.addedToMerged(
        patternId,
        recurrenceEvidence(pullRequest, at),
        pullRequest,
      );
    }
  }

  private addedToMerged(
    patternId: PatternId,
    evidence: LessonEvidence,
    pullRequest: string,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const lesson = (await this.lessons.ofPattern(patternId)).find((each) =>
        each.holds('merge', pullRequest),
      );

      if (lesson) {
        await this.saved(lesson, lesson.withEvidence(evidence));
      }
    });
  }

  private async learnedFrom(outcome: SearchOutcome | null): Promise<void> {
    if (!outcome) {
      return;
    }

    for (const patternId of outcome.patternIds) {
      const pattern = await this.patterns.find(patternId);

      if (!pattern) {
        continue;
      }

      for (const record of lessonRecordsOf(outcome)) {
        await this.recorded(
          lessonPlaceOf(pattern, outcome.stationId, record.change),
          patternId,
          record,
        );
      }
    }
  }

  private recorded(
    place: LessonPlace,
    patternId: PatternId,
    record: LessonRecord,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const found = await this.lessons.ofChange(
        patternId,
        record.change?.candidateId ?? null,
      );

      if (found) {
        await this.saved(found, found.withEvidence(record.evidence));
        return;
      }

      const lesson = Lesson.learned({
        id: LessonId.of(this.ids.generate()),
        place,
        component: record.change && componentOf(record.change.diff),
        change: record.change,
        evidence: record.evidence,
        now: this.clock.now(),
      });

      await this.lessons.add(lesson);
      await this.consolidated(lesson);
      await this.widened(lesson);
    });
  }

  private async saved(lesson: Lesson, next: Lesson): Promise<void> {
    if (next !== lesson) {
      await this.lessons.save(next);
      await this.consolidated(next);
      await this.widened(next);
    }
  }

  // One step wider when lessons of other places confirm it; read again, as consolidating may have saved it.
  private async widened(lesson: Lesson): Promise<void> {
    const current = await this.lessons.find(lesson.id);
    const widening =
      current &&
      wideningOf(
        current,
        await this.lessons.ofWorkspace(current.workspaceId),
        this.clock.now(),
      );

    if (current && widening) {
      const wider = current.widened(widening);

      await this.lessons.save(wider);
      await this.consolidated(wider);
    }
  }

  private async consolidated(lesson: Lesson): Promise<void> {
    const same = await this.lessons.sameKeyAs(lesson);
    const pointed = supersededOf(same);

    for (const [at, each] of pointed.entries()) {
      if (each !== same[at]) {
        await this.lessons.save(each);
      }
    }
  }
}
