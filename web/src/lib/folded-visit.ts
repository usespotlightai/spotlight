import { t } from '@/lib/i18n';
import type { FoldedVisit, Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { plainPreview } from '@/lib/plain-preview';
import { movedBy, movedTo } from '@/lib/task-move';

export type PlacedVisits = {
  readonly before: ReadonlyMap<number, readonly FoldedVisit[]>;
  readonly after: readonly FoldedVisit[];
};

const firstLineOf = (body: string): string =>
  plainPreview(body.split('\n').find((line) => line.trim() !== '') ?? '');

const withReason = (move: NonNullable<Note['move']>): string =>
  nonEmpty(move.why)
    ? t('board.taskMove.moveWithReason', { move: movedTo(move), why: move.why })
    : movedTo(move);

const previewOfNote = (note: Note): string =>
  note.move && movedBy(note.move) !== null
    ? withReason(note.move)
    : firstLineOf(note.body);

export const previewOf = (visit: FoldedVisit): string =>
  previewOfNote(visit.closing ?? visit.first);

export const placeVisits = (
  folded: readonly FoldedVisit[],
  shown: readonly Note[],
): PlacedVisits => {
  const before = new Map<number, FoldedVisit[]>();
  const after: FoldedVisit[] = [];

  for (const visit of folded) {
    const next = shown.find((note) => note.position > visit.to);

    if (next) {
      before.set(next.position, [...(before.get(next.position) ?? []), visit]);
    } else {
      after.push(visit);
    }
  }

  return { before, after };
};
