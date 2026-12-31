import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskMark } from '@work/application/contracts/happenings.contract';
import {
  task,
  taskMark,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, eq, inArray, or, type SQL } from 'drizzle-orm';

// The tasks that have the branch or one of the marks. Undefined when neither is named.
export const correlatedWith = (
  db: DrizzleDatabase,
  workspaceId: WorkspaceId,
  branch: string | null,
  marks: readonly TaskMark[],
): SQL | undefined =>
  or(
    nonEmpty(branch) ? eq(task.branch, branch) : undefined,
    marks.length > 0
      ? inArray(
          task.id,
          db
            .select({ id: taskMark.taskId })
            .from(taskMark)
            .where(
              and(
                eq(taskMark.workspaceId, workspaceId.value),
                or(
                  ...marks.map((mark) =>
                    and(
                      eq(taskMark.kind, mark.kind),
                      eq(taskMark.value, mark.value),
                    ),
                  ),
                ),
              ),
            ),
        )
      : undefined,
  );
