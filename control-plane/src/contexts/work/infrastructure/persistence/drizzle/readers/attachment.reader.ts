import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type {
  AttachmentHolder,
  AttachmentReaderPort,
  AttachmentRecord,
} from '@work/application/ports/attachment-reader.port';
import { attachmentClaim } from '@work/infrastructure/persistence/drizzle/schemas/attachment.schema';
import {
  chat,
  chatAttachment,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { taskProposalAttachment } from '@work/infrastructure/persistence/drizzle/schemas/task-proposal.schema';
import { taskAttachment } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { eq } from 'drizzle-orm';

@Injectable()
export class DrizzleAttachmentReader implements AttachmentReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async find(id: string): Promise<AttachmentRecord | null> {
    const found = firstOf(
      await this.db
        .select({
          workspaceId: attachmentClaim.workspaceId,
          tasked: taskAttachment,
          proposed: taskProposalAttachment,
          chatted: chatAttachment,
          chatStartedById: chat.startedById,
          chatTeamId: chat.teamId,
        })
        .from(attachmentClaim)
        .leftJoin(chat, eq(chat.id, attachmentClaim.chatId))
        .leftJoin(taskAttachment, eq(taskAttachment.id, attachmentClaim.id))
        .leftJoin(
          taskProposalAttachment,
          eq(taskProposalAttachment.id, attachmentClaim.id),
        )
        .leftJoin(chatAttachment, eq(chatAttachment.id, attachmentClaim.id))
        .where(eq(attachmentClaim.id, id))
        .limit(1),
    );

    const attachment = found?.tasked ?? found?.proposed ?? found?.chatted;
    const taskId = found?.tasked?.taskId ?? found?.proposed?.taskId;
    const holder: AttachmentHolder | null = nonEmpty(taskId)
      ? { kind: 'task', taskId }
      : found !== undefined &&
          found.chatStartedById !== null &&
          found.chatStartedById !== '' &&
          nonEmpty(found.chatTeamId)
        ? {
            kind: 'chat',
            startedById: found.chatStartedById,
            teamId: found.chatTeamId,
          }
        : null;

    return found && attachment && holder
      ? {
          id: attachment.id,
          name: attachment.name,
          contentType: attachment.contentType,
          size: attachment.size,
          workspaceId: found.workspaceId,
          holder,
        }
      : null;
  }
}
