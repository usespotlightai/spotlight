import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  type TaskProposalEntry,
  TaskProposalSet,
} from '@work/domain/aggregates/task-proposal-set.aggregate';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { TaskProposalVersionConflictError } from '@work/domain/exceptions/task-proposal-version-conflict.error';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { claimAttachments } from '@work/infrastructure/persistence/drizzle/attachment-claims';
import { proposalStageOf } from '@work/infrastructure/persistence/drizzle/mappers/task-proposal-stage.mapper';
import {
  taskProposal,
  taskProposalAttachment,
  taskProposalSet,
} from '@work/infrastructure/persistence/drizzle/schemas/task-proposal.schema';
import { and, asc, eq } from 'drizzle-orm';

type SetRow = typeof taskProposalSet.$inferSelect;
type ProposalRow = typeof taskProposal.$inferSelect;
type AttachmentRow = typeof taskProposalAttachment.$inferSelect;

const toEntry = (
  row: ProposalRow,
  attachments: readonly AttachmentRow[],
): TaskProposalEntry => ({
  runId: RunId.of(row.runId),
  proposedAt: row.proposedAt,
  attachments: attachments
    .filter((each) => each.number === row.number)
    .sort((one, other) => one.place - other.place)
    .map((each) => Attachment.rehydrate(each)),
  proposal: TaskProposal.rehydrate({
    position: ProposalPosition.of(row.number),
    placement: ProposalPlacement.of({
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    }),
    title: TaskTitle.of(row.title),
    description: nonEmpty(row.description)
      ? TaskDescription.of(row.description)
      : null,
    base: nonEmpty(row.base) ? Branch.of(row.base) : null,
    stage: proposalStageOf({
      position: ProposalPosition.of(row.number),
      state: row.state,
      taskId: row.createdTaskId,
      decidedAt: row.decidedAt,
      replacedBy: row.replacedBy,
      dismissedBecause: row.dismissedBecause,
    }),
    blockedBy: row.blockedBy.map((each) => ProposalPosition.of(each)),
    blockedByTasks: row.blockedByTasks.map((each) => TaskId.of(each)),
  }),
});

@Injectable()
export class DrizzleTaskProposalSetRepository implements TaskProposalSetRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(taskId: TaskId): Promise<TaskProposalSet | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(taskProposalSet)
        .where(eq(taskProposalSet.taskId, taskId.value))
        .limit(1),
    );

    return found ? this.withEntries(found) : null;
  }

  async findLocked(taskId: TaskId): Promise<TaskProposalSet | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(taskProposalSet)
        .where(eq(taskProposalSet.taskId, taskId.value))
        .limit(1)
        .for('update'),
    );

    return found ? this.withEntries(found) : null;
  }

  private async withEntries(found: SetRow): Promise<TaskProposalSet> {
    const proposals = await this.context.db
      .select()
      .from(taskProposal)
      .where(eq(taskProposal.taskId, found.taskId))
      .orderBy(asc(taskProposal.number));
    const attachments = await this.context.db
      .select()
      .from(taskProposalAttachment)
      .where(eq(taskProposalAttachment.taskId, found.taskId));

    return TaskProposalSet.rehydrate({
      taskId: TaskId.of(found.taskId),
      workspaceId: WorkspaceId.of(found.workspaceId),
      entries: proposals.map((each) => toEntry(each, attachments)),
      version: found.version,
    });
  }

  async save(saved: TaskProposalSet): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.versioned(saved);
      await this.writeEntries(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  async remove(removed: TaskProposalSet): Promise<void> {
    const gone = await this.context.db
      .delete(taskProposalSet)
      .where(
        and(
          eq(taskProposalSet.taskId, removed.taskId.value),
          eq(taskProposalSet.version, removed.version),
        ),
      )
      .returning({ taskId: taskProposalSet.taskId });

    if (gone.length === 0) {
      throw new TaskProposalVersionConflictError(removed.taskId.value);
    }
  }

  private async versioned(saved: TaskProposalSet): Promise<void> {
    const written =
      saved.version === 0
        ? await this.context.db
            .insert(taskProposalSet)
            .values({
              taskId: saved.taskId.value,
              workspaceId: saved.workspaceId.value,
              version: 1,
            })
            .onConflictDoNothing({ target: taskProposalSet.taskId })
            .returning({ taskId: taskProposalSet.taskId })
        : await this.context.db
            .update(taskProposalSet)
            .set({ version: saved.version + 1 })
            .where(
              and(
                eq(taskProposalSet.taskId, saved.taskId.value),
                eq(taskProposalSet.version, saved.version),
              ),
            )
            .returning({ taskId: taskProposalSet.taskId });

    if (written.length === 0) {
      throw new TaskProposalVersionConflictError(saved.taskId.value);
    }
  }

  private async writeEntries(saved: TaskProposalSet): Promise<void> {
    await claimAttachments(
      this.context.db,
      saved.workspaceId,
      { taskId: saved.taskId.value },
      saved.entries.flatMap((each) => each.attachments),
    );

    for (const { number, entry } of saved.entries.map((each, at) => ({
      number: at + 1,
      entry: each,
    }))) {
      const { proposal } = entry;
      const decided = {
        state: proposal.state,
        createdTaskId: proposal.taskId?.value ?? null,
        decidedAt: proposal.decidedAt,
        replacedBy: proposal.replacedBy?.value ?? null,
        dismissedBecause: proposal.dismissedBecause?.value ?? null,
      };

      await this.context.db
        .insert(taskProposal)
        .values({
          taskId: saved.taskId.value,
          number,
          runId: entry.runId.value,
          proposedAt: entry.proposedAt,
          lineId: proposal.placement.lineId.value,
          stationId: proposal.placement.stationId.value,
          title: proposal.title.value,
          description: proposal.description?.value ?? null,
          base: proposal.base?.value ?? null,
          blockedBy: proposal.blockedBy.map((each) => each.value),
          blockedByTasks: proposal.blockedByTasks.map((each) => each.value),
          ...decided,
        })
        .onConflictDoUpdate({
          target: [taskProposal.taskId, taskProposal.number],
          set: decided,
        });

      if (entry.attachments.length === 0) {
        continue;
      }

      await this.context.db
        .insert(taskProposalAttachment)
        .values(
          entry.attachments.map((each, place) => ({
            id: each.id.value,
            taskId: saved.taskId.value,
            number,
            place,
            name: each.name,
            contentType: each.contentType,
            size: each.size,
          })),
        )
        .onConflictDoNothing({ target: taskProposalAttachment.id });
    }
  }
}
