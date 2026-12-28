// The zone of this browser, so that "tomorrow at 9" means the reader's 9.
export const timeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone;
