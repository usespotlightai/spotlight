import { nonEmpty } from '@/lib/non-empty';

type Move = {
  readonly station: string | null;
  readonly person: { readonly name: string } | null;
};

export const movedBy = (move: Move | null): string | null =>
  move?.person && nonEmpty(move.person.name) ? move.person.name : null;

export const movedTo = (move: Move): string => {
  const to = `Moved to ${move.station ?? 'another station'}`;
  const by = movedBy(move);

  return by === null ? to : `${to} by ${by}`;
};
