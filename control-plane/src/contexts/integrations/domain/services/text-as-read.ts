/** What a person wrote, as Spotlight passes it on: as Markdown, or word for word where it could not be converted. */
export const textAsRead = (written: string, markdown: string | null): string =>
  markdown ?? written;
