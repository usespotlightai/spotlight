interface DiffHunk {
  readonly id: string;
  readonly path: string;
  readonly index: number;
  readonly header: string;
  readonly lines: readonly string[];
}

const FILE = 'diff --git ';

const HUNK = /^(@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/;

const NO_FILE = '/dev/null';

const unquoted = (name: string): string =>
  name.startsWith('"') && name.endsWith('"') ? name.slice(1, -1) : name;

const nameIn = (line: string, side: 'a/' | 'b/'): string | null => {
  const name = unquoted(line.slice(4).replace(/\t.*$/, ''));

  if (name === NO_FILE) {
    return null;
  }

  return name.startsWith(side) ? name.slice(side.length) : name;
};

const pathOf = (folder: string, name: string): string =>
  folder === '' || folder === '.' ? name : `${folder}/${name}`;

export const hunksOfDiff = (folder: string, diff: string): DiffHunk[] => {
  const hunks: DiffHunk[] = [];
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
