type Piece =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'one' | 'within-folder' | 'any' | 'folders' | 'below' };

// A `**/` that begins the name of a folder stands for any number of folders, also for none.
const PIECE = /(?<![^/])(?:\*\*\/)+|\*\*|\*|\?|[^*?]+/g;

// Changed paths are named from the root without a slash before them.
const FROM_ROOT = /^\//;

const BELOW = /(?:\/\*\*)+$/;

const pieceOf = (written: string): Piece => {
  switch (written) {
    case '**':
      return { kind: 'any' };
    case '*':
      return { kind: 'within-folder' };
    case '?':
      return { kind: 'one' };
    default:
      return written.startsWith('**/')
        ? { kind: 'folders' }
        : { kind: 'text', text: written };
  }
};

const SEPARATOR = '/';

/** The places in the path where this piece can end, given those where it can start. */
const endsOf = (
  piece: Piece,
  path: string,
  starts: ReadonlySet<number>,
): ReadonlySet<number> => {
  const ends = new Set<number>();

  if (piece.kind === 'text') {
    for (const at of starts) {
      if (path.startsWith(piece.text, at)) {
        ends.add(at + piece.text.length);
      }
    }

    return ends;
  }

  if (piece.kind === 'one') {
    for (const at of starts) {
      if (at < path.length && path[at] !== SEPARATOR) {
        ends.add(at + 1);
      }
    }

    return ends;
  }

  if (piece.kind === 'below') {
    for (const at of starts) {
      if (at === path.length || path[at] === SEPARATOR) {
        ends.add(path.length);
      }
    }

    return ends;
  }

  if (piece.kind === 'folders') {
    const first = Math.min(...starts);

    for (let at = first; at < path.length; at += 1) {
      if (path[at] === SEPARATOR) {
        ends.add(at + 1);
      }
    }

    return new Set([...starts, ...ends]);
  }

  for (const start of starts) {
    // What a start before this one already reached, it reached for this one too.
    for (let at = start; at <= path.length && !ends.has(at); at += 1) {
      ends.add(at);

      if (piece.kind === 'within-folder' && path[at] === SEPARATOR) {
        break;
      }
    }
  }

  return ends;
};

/** A pattern for changed files: `*` and `?` stay within a folder. `db/` and `db/**` are db itself, as a link or a submodule is, and all below it. A `**` before a folder or a file is any number of folders, also none. Every pattern starts at the root, with or without a `/` before it. */
export class PathPattern {
  private constructor(private readonly pieces: readonly Piece[]) {}

  static of(glob: string): PathPattern {
    const whole = (glob.endsWith(SEPARATOR) ? `${glob}**` : glob).replace(
      FROM_ROOT,
      '',
    );

    const named = whole.replace(BELOW, '');
    const pieces = (named.match(PIECE) ?? []).map(pieceOf);

    return new PathPattern(
      named === whole ? pieces : [...pieces, { kind: 'below' }],
    );
  }

  // Follows every way to match at once, so more `*` in a pattern do not multiply the work.
  matches(path: string): boolean {
    let places: ReadonlySet<number> = new Set([0]);

    for (const piece of this.pieces) {
      places = endsOf(piece, path, places);

      if (places.size === 0) {
        return false;
      }
    }

    return places.has(path.length);
  }
}
