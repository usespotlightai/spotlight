import type { CheckPatternReading } from '@replays/domain/services/check-pattern-reading';

const ofRuns = ({ shown, scored }: { shown: number; scored: number }): string =>
  `${shown} of ${scored}`;

// Why a check stands where it does on the pattern its pull request fixes, in one sentence.
export const checkPatternReasonOf = (reading: CheckPatternReading): string => {
  switch (reading.verdict) {
    case 'running':
      return 'Checking whether the change shows the pattern less on its tasks.';
    case 'unmeasured':
      return 'No run of the pattern’s tasks could be scored, so the fix is unproven.';
    case 'not-reproduced':
      return 'The live config didn’t show the pattern in replay, so only its live rate can prove the fix.';
    case 'dropped':
      return `The change showed the pattern in ${ofRuns(reading.change)} runs of its tasks, against ${ofRuns(reading.live)} for the live config.`;
    case 'not-dropped':
      return `The change showed the pattern in ${ofRuns(reading.change)} runs of its tasks, no fewer than the live config’s ${ofRuns(reading.live)}.`;
  }
};
