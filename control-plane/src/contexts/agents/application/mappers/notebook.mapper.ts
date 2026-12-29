import type {
  NotebookDto,
  NotebookRevisionDto,
} from '@agents/application/dto/notebook.dto';
import type { NotebookRevision } from '@agents/domain/aggregates/notebook.aggregate';

export const NotebookMapper = {
  toRevision({ number, by, at }: NotebookRevision): NotebookRevisionDto {
    return { revision: number, by: { kind: by.kind, id: by.id }, at };
  },

  toDto(revision: NotebookRevision | null): NotebookDto {
    if (!revision) {
      return { revision: 0, body: '', written: null };
    }

    const { revision: number, by, at } = NotebookMapper.toRevision(revision);

    return { revision: number, body: revision.body.value, written: { by, at } };
  },
};
