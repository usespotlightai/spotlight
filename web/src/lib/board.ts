import type { StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export const BOARD_VIEWS = [
  { id: 'backlog', label: t('board.board.backlog') },
  { id: 'active', label: t('board.board.active') },
  { id: 'completed', label: t('board.board.completed') },
] as const;

export type BoardView = (typeof BOARD_VIEWS)[number]['id'];

const FALLBACK_BOARD_VIEW: BoardView = 'active';

export const asBoardView = (raw: string | null): BoardView =>
  BOARD_VIEWS.find((view) => view.id === raw)?.id ?? FALLBACK_BOARD_VIEW;

const boardViewKey = (lineId: string) => `spotlight.board-view.${lineId}`;

export const storedBoardView = (lineId: string): BoardView => {
  try {
    return asBoardView(localStorage.getItem(boardViewKey(lineId)));
  } catch {
    return FALLBACK_BOARD_VIEW;
  }
};

export const storeBoardView = (lineId: string, view: BoardView): void => {
  try {
    localStorage.setItem(boardViewKey(lineId), view);
  } catch {}
};

export const inView = (
  view: BoardView,
  kind: StationResponseDto['kind'],
): boolean => (view === 'active' ? kind === 'work' : kind === view);
