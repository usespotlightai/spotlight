// A one-line preview or short quote shows Markdown as plain text. A quote
// that was cut short, or that had its lines joined, can keep a mark that no
// longer starts a line or has lost its pair, so those go too.
export const plainPreview = (markdown: string): string =>
  markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, (_, label: string) => label)
    .replace(/(\*\*|__|~~)(.+?)\1/g, (_, _mark: string, text: string) => text)
    .replace(
      /(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g,
      (_, before: string, text: string) => before + text,
    )
    .replace(/`+([^`]*)`+/g, (_, code: string) => code)
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+)/gm, '')
    .replace(/(^|[“"‘'])#{1,6}\s+/g, (_, before: string) => before)
    .replace(/\*\*(?=\S)|(?<=\S)\*\*|~~(?=\S)|(?<=\S)~~/g, '')
    .replace(/\s+/g, ' ')
    .trim();
