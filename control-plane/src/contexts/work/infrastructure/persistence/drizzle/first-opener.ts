import type { taskNote } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';

type OpenedNote = Pick<
  typeof taskNote.$inferSelect,
  'readAt' | 'readBy' | 'readByAt'
>;

// A server of the version before reads and unreads a note without the name. So the name counts only for the read it was
// stored with; otherwise nobody knows who opened the note.
export const firstOpenerOf = (note: OpenedNote): string | null =>
  note.readAt !== null && note.readByAt?.getTime() === note.readAt.getTime()
    ? note.readBy
    : null;
