const formats = new Map<string, Intl.DateTimeFormat>();

export const formatDate = (
  at: Date,
  options: Intl.DateTimeFormatOptions,
): string => {
  const key = JSON.stringify(options);
  let format = formats.get(key);

  if (!format) {
    format = new Intl.DateTimeFormat(undefined, options);
    formats.set(key, format);
  }

  return format.format(at);
};

export const formatDay = (day: string): string =>
  formatDate(new Date(`${day}T00:00:00Z`), {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

// A calendar month as the server gives it ("2026-12"), in words ("December 2026").
export const formatMonth = (month: string): string =>
  formatDate(new Date(`${month}-01T00:00:00Z`), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
