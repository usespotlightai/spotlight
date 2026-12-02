import { itemAt } from '@shared-kernel/domain/item-at';

interface ChangeHunk {
  readonly id: string;
  readonly path: string;
  readonly index: number;
  readonly header: string;
  readonly lines: readonly string[];
}

const FILE = 'diff --git ';

const HUNK = /^(@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/;

const NO_FILE = '/dev/null';

const ESCAPED: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
};

// Git quotes a name with unusual bytes and escapes them, as C does.
const unquoted = (name: string): string => {
  if (!(name.startsWith('"') && name.endsWith('"'))) {
    return name;
  }

  const bytes: number[] = [];
  const quoted = name.slice(1, -1);

  for (let at = 0; at < quoted.length; at += 1) {
    const octal = /^[0-3][0-7]{2}/.exec(quoted.slice(at + 1, at + 4))?.[0];
    const next = quoted.charAt(at + 1);

    if (quoted.charAt(at) !== '\\') {
      bytes.push(...new TextEncoder().encode(quoted.charAt(at)));
    } else if (octal !== undefined) {
      bytes.push(Number.parseInt(octal, 8));
      at += 3;
    } else {
      bytes.push(ESCAPED[next] ?? next.charCodeAt(0));
      at += 1;
    }
  }

  return new TextDecoder().decode(new Uint8Array(bytes));
};

const nameIn = (line: string, side: 'a/' | 'b/'): string | null => {
  const name = unquoted(line.slice(4).replace(/\t.*$/, ''));

  if (name === NO_FILE) {
    return null;
  }

  return name.startsWith(side) ? name.slice(side.length) : name;
};

const pathOf = (folder: string, name: string): string =>
  folder === '' || folder === '.' ? name : `${folder}/${name}`;

export const hunksOfDiff = (folder: string, diff: string): ChangeHunk[] => {
  const hunks: ChangeHunk[] = [];
  let before: string | null = null;
  let path: string | null = null;
  let index = 0;
  let lines: string[] | null = null;

  for (const line of diff.split('\n')) {
    const header = HUNK.exec(line)?.[1];

    if (line.startsWith(FILE)) {
      before = null;
      path = null;
      index = 0;
      lines = null;
    } else if (lines === null && line.startsWith('--- ')) {
      before = nameIn(line, 'a/');
    } else if (lines === null && line.startsWith('+++ ')) {
      path = nameIn(line, 'b/') ?? before;
    } else if (header !== undefined && path !== null) {
      index += 1;
      lines = [];
      const named = pathOf(folder, path);
      hunks.push({
        id: `${named}#${index}`,
        path: named,
        index,
        header,
        lines,
      });
    } else if (lines !== null && /^[ +-]/.test(line)) {
      lines.push(line);
    }
  }

  return hunks;
};

// A diff holds everything since the run began, so only the last attempt's counts: an earlier one misses what came after it.
export const lastAttemptsDiff = <Attempt, Diff>(
  attempts: readonly Attempt[],
  diffOf: (attempt: Attempt) => Diff | null,
): Diff | null => {
  const last = itemAt(attempts, attempts.length - 1);

  return last === undefined ? null : diffOf(last);
};
