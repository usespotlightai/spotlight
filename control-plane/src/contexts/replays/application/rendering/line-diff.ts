type DiffLineKind = 'same' | 'removed' | 'added';

export interface DiffLine {
  readonly kind: DiffLineKind;
  readonly text: string;
}

export interface DiffHunk {
  readonly wasStart: number;
  readonly wasCount: number;
  readonly nowStart: number;
  readonly nowCount: number;
  readonly lines: readonly DiffLine[];
}

// Past this many cells the LCS table costs too much; the middle then reads as
// removed whole and added whole, which is still a correct diff.
const MAX_CELLS = 4_000_000;

const linesOf = (text: string): string[] => text.split(/\r?\n/);

const replaced = (
  was: readonly string[],
  now: readonly string[],
): DiffLine[] => [
  ...was.map((text) => ({ kind: 'removed' as const, text })),
  ...now.map((text) => ({ kind: 'added' as const, text })),
];

const lcsDiff = (
  was: readonly string[],
  now: readonly string[],
): DiffLine[] => {
  if (
    was.length === 0 ||
    now.length === 0 ||
    was.length * now.length > MAX_CELLS
  ) {
    return replaced(was, now);
  }

  const width = now.length + 1;
  const table = new Uint32Array((was.length + 1) * width);

  for (let at = was.length - 1; at >= 0; at -= 1) {
    for (let to = now.length - 1; to >= 0; to -= 1) {
      table[at * width + to] =
        was[at] === now[to]
          ? table[(at + 1) * width + to + 1] + 1
          : Math.max(table[(at + 1) * width + to], table[at * width + to + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let at = 0;
  let to = 0;

  while (at < was.length && to < now.length) {
    if (was[at] === now[to]) {
      lines.push({ kind: 'same', text: was[at] });
      at += 1;
      to += 1;
    } else if (table[(at + 1) * width + to] >= table[at * width + to + 1]) {
      lines.push({ kind: 'removed', text: was[at] });
      at += 1;
    } else {
      lines.push({ kind: 'added', text: now[to] });
      to += 1;
    }
  }

  return [...lines, ...replaced(was.slice(at), now.slice(to))];
};

// Every line of both texts, in order, each marked same, removed or added.
export const lineDiff = (was: string, now: string): readonly DiffLine[] => {
  const before = linesOf(was);
  const after = linesOf(now);
  let head = 0;

  while (
    head < before.length &&
    head < after.length &&
    before[head] === after[head]
  ) {
    head += 1;
  }

  let tail = 0;

  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail += 1;
  }

  const same = (text: string): DiffLine => ({ kind: 'same', text });

  return [
    ...before.slice(0, head).map(same),
    ...lcsDiff(
      before.slice(head, before.length - tail),
      after.slice(head, after.length - tail),
    ),
    ...before.slice(before.length - tail).map(same),
  ];
};

// The changed lines with `context` unchanged lines around them, grouped into
// hunks the way a unified diff groups them. Line numbers count from 1.
export const diffHunks = (
  lines: readonly DiffLine[],
  context = 3,
): readonly DiffHunk[] => {
  const changed = lines.flatMap((each, at) =>
    each.kind === 'same' ? [] : [at],
  );
  const ranges: { from: number; to: number }[] = [];

  for (const at of changed) {
    const from = Math.max(0, at - context);
    const to = Math.min(lines.length, at + context + 1);
    const last = ranges[ranges.length - 1] as
      | { from: number; to: number }
      | undefined;

    if (last !== undefined && from <= last.to) {
      last.to = Math.max(last.to, to);
    } else {
      ranges.push({ from, to });
    }
  }

  return ranges.map(({ from, to }) =>
    hunkOf(lines.slice(0, from), lines.slice(from, to)),
  );
};

const counted = (part: readonly DiffLine[], skip: DiffLineKind): number =>
  part.filter((each) => each.kind !== skip).length;

const hunkOf = (
  before: readonly DiffLine[],
  shown: readonly DiffLine[],
): DiffHunk => {
  const wasCount = counted(shown, 'added');
  const nowCount = counted(shown, 'removed');

  return {
    wasStart: counted(before, 'added') + (wasCount > 0 ? 1 : 0),
    wasCount,
    nowStart: counted(before, 'removed') + (nowCount > 0 ? 1 : 0),
    nowCount,
    lines: shown,
  };
};

// The first `keep` lines of a hunk, with its header counts matching them.
export const cutHunk = (hunk: DiffHunk, keep: number): DiffHunk => {
  const wasBefore = hunk.wasStart - (hunk.wasCount > 0 ? 1 : 0);
  const nowBefore = hunk.nowStart - (hunk.nowCount > 0 ? 1 : 0);
  const cut = hunkOf([], hunk.lines.slice(0, keep));

  return {
    ...cut,
    wasStart: wasBefore + cut.wasStart,
    nowStart: nowBefore + cut.nowStart,
  };
};
