import { MARKS_AWAITED_FOR_MS } from '@replays/domain/services/judge-marks';

const DAY_MS = 24 * 60 * 60 * 1_000;

const WITHIN = `within ${MARKS_AWAITED_FOR_MS / DAY_MS} days`;

// When a month that only second judgings leave without room has it again.
export const ROOM_RETURNS = `That room returns once the verdicts are in, ${WITHIN}.`;

export const PAUSED_FOR_VERDICTS = `Paused: the line’s search month keeps room for judging replays a second time until the verdicts are in, ${WITHIN}.`;
