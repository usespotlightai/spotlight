import { t } from '@/lib/i18n';
import type { Note } from '@/lib/inbox';
import { movedBy } from '@/lib/task-move';

export function MovedByPerson({ note }: { note: Note }) {
  const name = movedBy(note.move);

  if (name === null) {
    return null;
  }

  return (
    <p className="text-muted-foreground text-xs">
      {t('inbox.movedByPerson.nameMovedTheTask', { name })}
    </p>
  );
}
