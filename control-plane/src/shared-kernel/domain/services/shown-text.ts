/** A text as GitHub shows it to its readers: without its hidden comments. What one of them names is asked of nobody. */
export const withoutHidden = (text: string): string => {
  const shown: string[] = [];
  let from = 0;

  for (;;) {
    const start = text.indexOf('<!--', from);
    const end = start === -1 ? -1 : text.indexOf('-->', start + 2);

    if (end === -1) {
      return [...shown, text.slice(from)].join('');
    }
    shown.push(text.slice(from, start));
    from = end + '-->'.length;
  }
};
