/** What somebody says in a text themselves: without the code it shows, and without the lines it quotes. */
export const spokenIn = (text: string): string =>
  text
    .replace(/^[ \t]{0,3}>.*$/gm, ' ')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
