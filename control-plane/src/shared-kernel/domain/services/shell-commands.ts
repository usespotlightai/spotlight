const SEPARATORS = new Set([';', '\n', '&', '|', '(', ')']);

/** How a simple command hands on its exit status: into a pipe, to `||`, or neither. */
type Link = 'pipe' | 'or' | null;

export interface ShellStatement {
  readonly words: readonly string[];
  readonly link: Link;
}

interface Heredoc {
  readonly delimiter: string;
  readonly indented: boolean;
}

/**
 * The simple commands a shell script runs, each as its words with quotes
 * removed. Heredoc bodies, redirections and `$(…)` inside quotes are left out.
 */
export const shellCommandsOf = (script: string): string[][] =>
  shellStatementsOf(script).map((each) => [...each.words]);

/** The simple commands of a script, each with what follows it: a pipe, `||`, or neither. */
export const shellStatementsOf = (script: string): ShellStatement[] => {
  const commands: ShellStatement[] = [];
  const heredocs: Heredoc[] = [];
  let words: string[] = [];
  let word: string | null = null;
  let redirected = false;
  let at = 0;

  const endWord = () => {
    if (word !== null) {
      if (redirected) {
        redirected = false;
      } else {
        words.push(word);
      }
    }
    word = null;
  };
  const endCommand = (link: Link = null) => {
    endWord();
    if (words.length > 0) {
      commands.push({ words, link });
    }
    words = [];
  };
  const skipHeredocs = () => {
    while (heredocs.length > 0) {
      const heredoc = heredocs.shift();

      while (heredoc && at < script.length) {
        const end = script.indexOf('\n', at);
        const line = script.slice(at, end === -1 ? script.length : end);

        at = end === -1 ? script.length : end + 1;
        if ((heredoc.indented ? line.trim() : line) === heredoc.delimiter) {
          break;
        }
      }
    }
  };

  while (at < script.length) {
    const char = script[at];

    if (char === '\\' && at + 1 < script.length) {
      if (script[at + 1] !== '\n') {
        word = (word ?? '') + script[at + 1];
      }
      at += 2;
      continue;
    }
    if (char === "'" || char === '"') {
      const close = script.indexOf(char, at + 1);
      const end = close === -1 ? script.length : close;

      word = (word ?? '') + script.slice(at + 1, end);
      at = end + 1;
      continue;
    }
    if (char === '<' && script[at + 1] === '<' && script[at + 2] !== '<') {
      endWord();
      at += 2;
      const indented = script[at] === '-';

      if (indented) {
        at += 1;
      }
      const delimiter = /^\s*(['"]?)([^\s'";&|<>()]+)\1/.exec(script.slice(at));

      if (delimiter) {
        heredocs.push({ delimiter: delimiter[2], indented });
        at += delimiter[0].length;
      }
      continue;
    }
    if (char === '>' || char === '<') {
      const fd = word !== null && /^\d+$/.test(word);

      if (!fd) {
        endWord();
      }
      word = null;
      at += 1;
      while (script[at] === '>' || script[at] === '|') {
        at += 1;
      }
      if (script[at] === '&') {
        at += 1;
        while (/[\d-]/.test(script[at] ?? '')) {
          at += 1;
        }
      } else {
        redirected = true;
      }
      continue;
    }
    if (char === '\n') {
      endCommand();
      at += 1;
      skipHeredocs();
      continue;
    }
    if (char === '|') {
      const or = script[at + 1] === '|';

      endCommand(or ? 'or' : 'pipe');
      at += or || script[at + 1] === '&' ? 2 : 1;
      continue;
    }
    if (SEPARATORS.has(char)) {
      endCommand();
      at += 1;
      continue;
    }
    if (/\s/.test(char)) {
      endWord();
      at += 1;
      continue;
    }
    if (char === '#' && word === null) {
      const end = script.indexOf('\n', at);

      at = end === -1 ? script.length : end;
      continue;
    }

    word = (word ?? '') + char;
    at += 1;
  }

  endCommand();

  return commands;
};
