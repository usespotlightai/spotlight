import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { PushAnswersPort } from '@work/application/ports/push-answers.port';
import {
  PushAnswer,
  type PushedRef,
} from '@work/domain/value-objects/push-answer.vo';
import { pushAnswer } from '@work/infrastructure/persistence/drizzle/schemas/push-answer.schema';
import { and, eq, lte } from 'drizzle-orm';

const keyOf = ({ runId, repository, update }: PushedRef) => ({
  runId: runId.value,
  repository: repository.value.toLowerCase(),
  ref: update.ref,
  fromCommit: update.from.value,
  toCommit: update.to.value,
});

const isTo = (pushed: PushedRef) => {
  const key = keyOf(pushed);

  return and(
    eq(pushAnswer.runId, key.runId),
    eq(pushAnswer.repository, key.repository),
    eq(pushAnswer.ref, key.ref),
    eq(pushAnswer.fromCommit, key.fromCommit),
    eq(pushAnswer.toCommit, key.toCommit),
  );
};

@Injectable()
export class DrizzlePushAnswers implements PushAnswersPort {
  constructor(private readonly context: DrizzleContext) {}

  async keep(answer: PushAnswer): Promise<void> {
    const row = {
      ...keyOf(answer.pushed),
      taskId: answer.taskId.value,
      denial: answer.denial,
      hooks: answer.hooks,
      once: answer.once,
      at: answer.at,
    };

    await this.context.db
      .insert(pushAnswer)
      .values(row)
      .onConflictDoUpdate({
        target: [
          pushAnswer.runId,
          pushAnswer.repository,
          pushAnswer.ref,
          pushAnswer.fromCommit,
          pushAnswer.toCommit,
        ],
        set: row,
      });
    await this.context.db
      .delete(pushAnswer)
      .where(
        and(
          eq(pushAnswer.taskId, answer.taskId.value),
          lte(pushAnswer.at, PushAnswer.outdatedBefore(answer.at)),
        ),
      );
  }

  async to(pushed: PushedRef): Promise<PushAnswer | null> {
    const row = firstOf(
      await this.context.db.select().from(pushAnswer).where(isTo(pushed)),
    );

    return row
      ? PushAnswer.rehydrate({
          pushed,
          taskId: TaskId.of(row.taskId),
          denial: row.denial,
          hooks: row.hooks,
          once: row.once,
          at: row.at,
        })
      : null;
  }

  async forget(pushed: PushedRef): Promise<void> {
    await this.context.db.delete(pushAnswer).where(isTo(pushed));
  }
}
