import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatSummaryDto } from '@work/application/dto/chat.dto';
import type { ListChangesDto } from '@work/application/dto/list-changes.dto';
import { FIRST_PAGE } from '@work/application/dto/page.dto';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type { WorkChangesPort } from '@work/application/ports/work-changes.port';
import type { ReadChatChangesQuery } from '@work/application/queries/read-chat-changes.query';
import { ListPosition } from '@work/application/services/list-position';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

export class ReadChatChangesHandler implements QueryHandlerPort<
  ReadChatChangesQuery,
  ListChangesDto<ChatSummaryDto> | null
> {
  constructor(
    private readonly chats: ChatReaderPort,
    private readonly changes: WorkChangesPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(
    query: ReadChatChangesQuery,
  ): Promise<ListChangesDto<ChatSummaryDto> | null> {
    try {
      const viewer = UserId.of(query.viewerId);
      const member = await this.access.seenTeam(
        TeamId.of(query.teamId),
        viewer,
      );

      if (!member) {
        return null;
      }

      const held = ListPosition.parse(query.since);
      const { sequences, layout, touched } = await this.changes.ofTeam(
        member.teamId,
        { since: held?.sequences ?? null, person: viewer, queuedToo: true },
      );
      const position = ListPosition.at(sequences, [layout]);
      const changed = held?.drawnAs(position) === true ? touched : null;
      const found = changed
        ? {
            items: await this.chats.startedByAmong(
              member.teamId,
              viewer,
              changed.chatIds.map(ChatId.of),
            ),
            next: null,
          }
        : await this.chats.startedBy(member.teamId, viewer, FIRST_PAGE, null);
      const listed = new Set(found.items.map((each) => each.id));

      return {
        whole: changed === null,
        items: found.items,
        removed: changed ? changed.chatIds.filter((id) => !listed.has(id)) : [],
        next: found.next,
        position: position.toString(),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
