import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  TaskProposalReaderPort,
  TaskProposalView,
} from '@work/application/ports/task-proposal-reader.port';
import { proposalBlocks } from '@work/domain/entities/task-proposal.entity';
import { ProposalPlaces } from '@work/infrastructure/persistence/drizzle/readers/proposal-places';
import {
  taskProposal,
  taskProposalAttachment,
} from '@work/infrastructure/persistence/drizzle/schemas/task-proposal.schema';
import { asc, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleTaskProposalReader implements TaskProposalReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async ofTask(
    taskId: TaskId,
    runId: RunId | null,
  ): Promise<readonly TaskProposalView[]> {
    const [all, attachments] = await Promise.all([
      this.db
        .select()
        .from(taskProposal)
        .where(eq(taskProposal.taskId, taskId.value))
        .orderBy(asc(taskProposal.number)),
      this.db
        .select()
        .from(taskProposalAttachment)
        .where(eq(taskProposalAttachment.taskId, taskId.value))
        .orderBy(asc(taskProposalAttachment.place)),
    ]);
    const shown = runId
      ? all.filter((each) => each.runId === runId.value)
      : all;
    const places = await ProposalPlaces.of(this.db, {
      stationIds: shown.map((each) => each.stationId),
      blockerIds: shown.flatMap((each) => each.blockedByTasks),
    });

    return shown.map((each) => ({
      number: each.number,
      runId: each.runId,
      proposedAt: each.proposedAt.toISOString(),
      attachments: attachments
        .filter((attached) => attached.number === each.number)
        .map((attached) => ({
          id: attached.id,
          name: attached.name,
          contentType: attached.contentType,
          size: attached.size,
        })),
      proposal: places.view(
        { ...each, taskId: each.createdTaskId },
        (number) => {
          const earlier = all.find((one) => one.number === number);

          return earlier ? proposalBlocks(earlier.state) : false;
        },
      ),
    }));
  }
}
