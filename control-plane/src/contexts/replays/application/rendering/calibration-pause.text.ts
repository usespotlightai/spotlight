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
  }
};

const resumesOnce = (pause: CalibrationPause): string => {
  switch (pause.kind) {
    case 'month':
      return 'It resumes once the line’s search month has room.';
    case 'ceiling':
      return 'It resumes once the replay_check ceiling is raised.';
    case 'unpriced':
      return 'It resumes once a run of the live config is priced.';
  }
};

// When it resumes, after what it holds up: searches of the station, while they wait for it.
export const calibrationPauseTodo = (
  pause: CalibrationPause,
  holdsSearches = false,
): string =>
  holdsSearches
    ? `Searches at this station wait until this calibration finishes or someone stops it. ${resumesOnce(pause)}`
    : resumesOnce(pause);
