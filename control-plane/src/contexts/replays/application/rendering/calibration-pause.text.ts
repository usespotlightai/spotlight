import { PAUSED_FOR_VERDICTS } from '@replays/application/rendering/room-returns.text';
import type { CalibrationPause } from '@replays/domain/services/calibration-resume';
import type { Money } from '@replays/domain/value-objects/money.vo';

const money = (of: Money): string =>
  of.currency === 'USD'
    ? `$${of.amount.toFixed(2)}`
    : `${of.amount.toFixed(2)} ${of.currency}`;

// One sentence on what a paused calibration waits for.
export const calibrationPauseText = (pause: CalibrationPause): string => {
  switch (pause.kind) {
    case 'month':
      if (pause.awaitsVerdicts) {
        return PAUSED_FOR_VERDICTS;
      }

      // A month Spotlight sizes has no monthly_ceiling to raise yet: the line sets one.
      return `Paused: ${pause.raise && !pause.raise.from ? 'set' : 'raise'} the line’s monthly_ceiling to ${money(pause.raiseTo)}${pause.renews ? `, or wait until the month renews on ${pause.renews.toISOString().slice(0, 10)}` : ''}.`;
    case 'ceiling':
      return `Paused: raise its ceiling to ${money(pause.raiseTo)}.`;
    case 'unpriced':
      return 'Paused: its runs aren’t priced yet.';
    case 'search':
      return 'Paused while a search measures the station.';
  }
};

// One sentence on when it resumes; a search that measures the station goes first.
export const calibrationPauseTodo = (
  pause: CalibrationPause,
  searching = false,
): string => {
  const over = searching ? ' and the search is over' : '';

  switch (pause.kind) {
    case 'month':
      return `It resumes once the line’s search month has room${over}.`;
    case 'ceiling':
      return `It resumes once the replay_check ceiling is raised${over}.`;
    case 'unpriced':
      return `It resumes once a run of the live config is priced${over}.`;
    case 'search':
      return 'It resumes once the search is over.';
  }
};
