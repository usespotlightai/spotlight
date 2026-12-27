// The time zone of the sender's browser. One that is not known here says nothing.
export const timeZoneInput = (value: unknown): string | null => {
  if (typeof value !== 'string' || value === '') {
    return null;
  }

  try {
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions()
      .timeZone;
  } catch {
    return null;
  }
};
