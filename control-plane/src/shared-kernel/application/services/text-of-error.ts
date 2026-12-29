// The text of something that was thrown, to store or show. It never throws, whatever that was: work that cannot write down its failure stays first in line and holds up what waits behind it. It has no NUL, which Postgres refuses in a text.
export const textOfError = (error: unknown): string => {
  try {
    return String(error instanceof Error ? error.message : error).replaceAll(
      '\u0000',
      '',
    );
  } catch {
    return 'An error that cannot be read';
  }
};
