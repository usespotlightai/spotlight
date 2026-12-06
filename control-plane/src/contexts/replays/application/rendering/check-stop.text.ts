// Said of a stopped check whose baseline another running check still measures against: only the check's own runs stopped.
export const stopNoteOf = (leftBaselineRunning: boolean): string | null =>
  leftBaselineRunning ? 'Its baseline keeps running for another check.' : null;
