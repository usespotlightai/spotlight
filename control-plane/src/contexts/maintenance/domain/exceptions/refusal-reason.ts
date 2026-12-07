// A refusal's reason as the end of one sentence: with its own stop, or one added.
export const refusalReasonOf = (reason: string): string =>
  /[.!?]$/.test(reason) ? reason : `${reason}.`;
