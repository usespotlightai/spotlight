import { trimmedLine } from '@platform/hcl/hcl';

type Around =
  | { readonly kind: 'code'; braces: number }
  | { readonly kind: 'quoted' }
  | { readonly kind: 'heredoc'; readonly marker: string };

// Each takes one token, with what is covered of it and the marker of a heredoc. A name and a comment are tokens too,
// so that nothing in them is taken for another one.
const CODE =
  /(\d+(?:\.\d*)?[eE][+-]?\d+)(?!\.?\d|[eE][+-]?\d)|\d[\d.]*|[\p{ID_Start}_][\p{ID_Continue}-]*|(?:#|\/\/)[^\n]*|\/\*(?:[^]*?\*\/|[^]*)|<<-?([\p{ID_Start}_][\p{ID_Continue}-]*)\r?\n|[^]/uy;
const QUOTED =
  /\\[^]|([\s\u0085]+|\$\$\{|%%\{|[$%](?!\{))|[$%]\{|[^\\"$%\s\u0085]+|[^]/uy;
const HEREDOC = /(\$\$\{|%%\{|[$%](?!\{))|[$%]\{|\n|[^$%\n]+|[^]/uy;

const TOKENS = { code: CODE, quoted: QUOTED, heredoc: HEREDOC };

const LINE = /[^\n]*/y;

const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at;

  return pattern.exec(text);
};

/**
 * The file with something plain over what the grammar misreads in it, each at its place: the spaces in a quoted text,
 * as the grammar drops those at its ends, a dollar or a percent sign that begins nothing, and a number such as 1e3. It
 * splits a file into tokens as Terraform does.
 */
export const coveredHcl = (text: string): string => {
  const around: Around[] = [{ kind: 'code', braces: 0 }];
  const pieces: string[] = [];
  let copied = 0;
  let at = 0;

  const cover = (from: number, to: number, sign: string) => {
    pieces.push(text.slice(copied, from), sign.repeat(to - from));
    copied = to;
  };

  while (at < text.length) {
    const here = around[around.length - 1];

    if (here.kind === 'heredoc' && text.charAt(at - 1) === '\n') {
      const line = matchAt(LINE, text, at)?.[0] ?? '';

      if (trimmedLine(line) === here.marker) {
        around.pop();
        at += line.length;
        continue;
      }
    }

    const found = matchAt(TOKENS[here.kind], text, at);

    if (!found) {
      break;
    }

    const [token] = found;
    const [, covered = '', marker] = found as readonly (string | undefined)[];

    if (covered !== '') {
      // Any digit does, as the value is read from the file itself.
      cover(at, at + covered.length, here.kind === 'code' ? '1' : '.');
    }
    at += token.length;

    if (here.kind !== 'code') {
      if (token === '${' || token === '%{') {
        around.push({ kind: 'code', braces: 0 });
      } else if (here.kind === 'quoted' && token === '"') {
        around.pop();
      }
    } else if (token === '"') {
      around.push({ kind: 'quoted' });
    } else if (marker !== undefined) {
      around.push({ kind: 'heredoc', marker });
    } else if (token === '{') {
      here.braces += 1;
    } else if (token === '}') {
      if (here.braces === 0 && around.length > 1) {
        around.pop();
      } else {
        here.braces -= 1;
      }
    }
  }

  return [...pieces, text.slice(copied)].join('');
};
