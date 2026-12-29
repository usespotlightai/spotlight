import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { OpenInboxEntryDto } from '@work/application/dto/inbox.dto';
import type { ListChangesDto } from '@work/application/dto/list-changes.dto';
import { InboxEntryMapper } from '@work/application/mappers/inbox-entry.mapper';
import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import {
  INBOX_SUBJECT,
  type InboxReaderPort,
  type InboxScope,
} from '@work/application/ports/inbox-reader.port';
import type {
  TouchedWork,
  WorkChangesPort,
} from '@work/application/ports/work-changes.port';
import type { ReadInboxChangesQuery } from '@work/application/queries/read-inbox-changes.query';
import { ListPosition } from '@work/application/services/list-position';
import type { WorkAccess } from '@work/application/services/work-access.service';

const rightsIn = (scope: InboxScope): string =>
  JSON.stringify([
    scope.workspaceId,
    scope.isAdmin,
    ...[scope.teamsSeen, scope.teamsActedOn].map((teams) => [...teams].sort()),
    // Somebody who joined again starts with other unread notices.
    [...scope.teamsJoined].map(([teamId, at]) => `${teamId} ${+at}`).sort(),
    [...scope.teamActors]
      .map(([teamId, each]) => [teamId, ...each.ids].join())
      .sort(),
  ]);

const subjectsOf = (touched: TouchedWork): readonly string[] => [
  ...touched.taskIds.map(INBOX_SUBJECT.task),
  ...touched.chatIds.map(INBOX_SUBJECT.chat),
  ...touched.noticeIds.map(INBOX_SUBJECT.notice),
];

export class ReadInboxChangesHandler implements QueryHandlerPort<
  ReadInboxChangesQuery,
  ListChangesDto<OpenInboxEntryDto> | null
> {
  constructor(
    private readonly inbox: InboxReaderPort,
    private readonly changes: WorkChangesPort,
    private readonly access: WorkAccess,
    private readonly hash: ContentHashPort,
  ) {}

  async execute(
    query: ReadInboxChangesQuery,
  ): Promise<ListChangesDto<OpenInboxEntryDto> | null> {
    try {
      const viewer = UserId.of(query.viewerId);
      const scope = await this.access.inboxOf(query.slug, viewer);

      if (!scope) {
        return null;
      }

      const held = ListPosition.parse(query.since);
      const { sequences, layout, touched } = await this.changes.inWorkspace(
        scope.workspaceId,
        { since: held?.sequences ?? null, person: viewer, queuedToo: true },
      );
      const position = ListPosition.at(sequences, [
        layout,
        this.hash.sha256(rightsIn(scope)).slice(0, 16),
      ]);
      const changed = held?.drawnAs(position) === true ? touched : null;
      const found = await this.inbox.openAbout(scope, changed);
      const open = new Set(found.map((each) => each.subject));

      return {
        whole: changed === null,
        items: found.map((each) => ({
          subject: each.subject,
          at: each.at.toISOString(),
          entry: InboxEntryMapper.toDto(each.entry),
        })),
        removed: changed
          ? subjectsOf(changed).filter((each) => !open.has(each))
          : [],
        next: null,
        position: position.toString(),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
