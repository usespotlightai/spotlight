import type {
  InboxEntryDto,
  InboxItemDto,
  InboxNoticeDto,
} from '@work/application/dto/inbox.dto';
import { NoteMapper } from '@work/application/mappers/note.mapper';
import type {
  InboxEntrySummary,
  InboxItemSummary,
  InboxNoticeSummary,
} from '@work/application/ports/inbox-reader.port';

const itemDtoOf = (item: InboxItemSummary): InboxItemDto => ({
  ...item,
  createdAt: item.createdAt.toISOString(),
  askedAt: item.askedAt.toISOString(),
  lastNote: item.lastNote && NoteMapper.toDto(item.lastNote),
  parts: item.parts.map((part) => ({
    id: part.id,
    kind: part.kind,
    form: part.form,
    about: part.about,
    asks: part.asks,
    at: part.arrivedAt.toISOString(),
    open: part.open,
    unread: part.unread,
    resolvable: part.resolvable,
    reopenable: part.reopenable,
  })),
});

const noticeDtoOf = (notice: InboxNoticeSummary): InboxNoticeDto => ({
  ...notice,
  askedAt: notice.askedAt.toISOString(),
});

const entryDtoOf = (entry: InboxEntrySummary): InboxEntryDto => {
  if (entry.kind === 'task') {
    return itemDtoOf(entry);
  }

  return entry.kind === 'notice'
    ? noticeDtoOf(entry)
    : { ...entry, askedAt: entry.askedAt.toISOString() };
};

export const InboxEntryMapper = {
  toDto: entryDtoOf,
  itemToDto: itemDtoOf,
  noticeToDto: noticeDtoOf,
};
