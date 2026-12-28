import type { Tree } from '@vscode/tree-sitter-wasm';

/** A part of a file, and the parts in it. */
export class HclNode {
  private readonly parts: HclNode[] = [];

  constructor(
    readonly type: string,
    readonly startIndex: number,
    readonly endIndex: number,
    readonly isNamed: boolean,
    readonly parent: HclNode | null,
    private readonly source: string,
  ) {
    parent?.parts.push(this);
  }

  get children(): readonly HclNode[] {
    return this.parts;
  }

  get text(): string {
    return this.source.slice(this.startIndex, this.endIndex);
  }
}

// A list of lists takes three of them for each list, and so does a sum for each number.
const MOST_LEVELS = 1_000;

/**
 * The parts of a file, read once. Whatever calls itself for the parts of a part goes no deeper than MOST_LEVELS, as a
 * file with more of them ends at tooDeep, which has to throw.
 */
export const hclTree = (
  tree: Tree,
  source: string,
  tooDeep: (at: number) => never,
): HclNode => {
  const cursor = tree.walk();

  try {
    const here = (parent: HclNode | null): HclNode =>
      new HclNode(
        cursor.nodeType,
        cursor.startIndex,
        cursor.endIndex,
        cursor.nodeIsNamed,
        parent,
        source,
      );
    const root = here(null);
    let node = root;
    let level = 0;

    for (;;) {
      if (cursor.gotoFirstChild()) {
        level += 1;
        if (level > MOST_LEVELS) {
          return tooDeep(cursor.startIndex);
        }
        node = here(node);
        continue;
      }
      while (!cursor.gotoNextSibling()) {
        if (!node.parent || !cursor.gotoParent()) {
          return root;
        }
        node = node.parent;
        level -= 1;
      }
      node = here(node.parent);
    }
  } finally {
    cursor.delete();
  }
};
