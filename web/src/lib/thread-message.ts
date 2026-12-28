import { sameDay } from '@/lib/day';
import { marksHold } from '@/lib/hold';
import {
  type ConversationItem,
  hasSignature,
  type Note,
  openedAt,
  showsInThread,
} from '@/lib/inbox';

const said = (note: Note): boolean =>
  note.body.trim() !== '' || note.attachments.length > 0;

export const showsMessage = (note: Note): boolean =>
  note.voice === 'world' || marksHold(note) || said(note);

/** Whether it shows its own time, so that only a new day has to show above it. */
export const showsTime = (note: Note): boolean =>
  hasSignature(note) && !marksHold(note);

/** The positions of the messages with a time or a day above them. */
export const marksIn = ({
  createdAt,
  notes,
}: Pick<ConversationItem, 'createdAt' | 'notes'>): Set<number> => {
  let before = createdAt;
  const marked = new Set<number>();

  for (const note of notes.filter(showsInThread)) {
    const same = showsTime(note)
      ? sameDay(before, note.at)
      : openedAt(before) === openedAt(note.at);

    if (!same) {
      marked.add(note.position);
    }

    before = note.at;
  }

  return marked;
};
