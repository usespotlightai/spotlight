import { mapPage, type Page } from '@shared-kernel/application/dto/page.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  InboxEntryDto,
  InboxItemViewDto,
  InboxNoticeDto,
} from '@work/application/dto/inbox.dto';
import { InboxEntryMapper } from '@work/application/mappers/inbox-entry.mapper';
import { NoteMapper } from '@work/application/mappers/note.mapper';
import type { InboxReaderPort } from '@work/application/ports/inbox-reader.port';
import type {
  ListInboxQuery,
  ReadInboxItemQuery,
  ReadInboxNoticeQuery,
} from '@work/application/queries/list-inbox.query';
import type { WorkAccess } from '@work/application/services/work-access.service';

export class ListInboxHandler implements QueryHandlerPort<
  ListInboxQuery,
  Page<InboxEntryDto> | null
> {
  constructor(
    private readonly inbox: InboxReaderPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(query: ListInboxQuery): Promise<Page<InboxEntryDto> | null> {
    try {
      const scope = await this.access.inboxOf(
        query.slug,
        UserId.of(query.viewerId),
      );

      if (!scope) {
        return null;
      }

      if (query.state === 'resolved') {
        return mapPage(
          await this.inbox.resolved(scope, query.page),
          InboxEntryMapper.toDto,
        );
      }

      const open = await this.inbox.open(scope);

      return { items: open.map(InboxEntryMapper.toDto), next: null };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}

export class ReadInboxItemHandler implements QueryHandlerPort<
  ReadInboxItemQuery,
  InboxItemViewDto | null
> {
  constructor(
    private readonly inbox: InboxReaderPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(query: ReadInboxItemQuery): Promise<InboxItemViewDto | null> {
    try {
      const scope = await this.access.inboxOf(
        query.slug,
        UserId.of(query.viewerId),
      );
      const found = scope && (await this.inbox.item(scope, query.itemId));

      return (
        found && {
          ...InboxEntryMapper.itemToDto(found),
          briefing: found.briefing,
          notes: found.notes.map(NoteMapper.toDto),
          folded: found.folded.map(NoteMapper.foldedToDto),
        }
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}

export class ReadInboxNoticeHandler implements QueryHandlerPort<
  ReadInboxNoticeQuery,
  InboxNoticeDto | null
> {
  constructor(
    private readonly inbox: InboxReaderPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(query: ReadInboxNoticeQuery): Promise<InboxNoticeDto | null> {
    try {
      const scope = await this.access.inboxOf(
        query.slug,
        UserId.of(query.viewerId),
      );
      const found = scope && (await this.inbox.notice(scope, query.noticeId));

      return found && InboxEntryMapper.noticeToDto(found);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
