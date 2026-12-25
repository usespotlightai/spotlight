import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type Move = {
  readonly station: string | null;
  readonly person: { readonly name: string } | null;
};

export const movedBy = (move: Move | null): string | null =>
  move?.person && nonEmpty(move.person.name) ? move.person.name : null;

export const movedTo = (move: Move): string => {
  const { station } = move;
  const person = movedBy(move);

  if (station === null) {
    return person === null
      ? t('board.taskMove.movedToAnother')
      : t('board.taskMove.movedToAnotherBy', { person });
  }

  return person === null
    ? t('board.taskMove.movedTo', { station })
    : t('board.taskMove.movedToBy', { station, person });
};
