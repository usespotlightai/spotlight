import { itemAt } from '@shared-kernel/domain/item-at';
import type { Node } from '@vscode/tree-sitter-wasm';

interface Refused {
  readonly at: number;
  // What is wrong, where a name helps.
  readonly why?: string;
}

const LAST_CHARACTER = 0x10_ff_ff;

const ESCAPED = /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|[^])/g;

const TEXTS = new Set(['heredoc_template', 'quoted_template', 'string_lit']);

const partsOf = (node: Node): Node[] =>
  node.children.filter(
    (each): each is Node => each !== null && each.type !== 'comment',
  );

// The words and signs of a node. A text is one of them, whatever it holds.
const tokensOf = (node: Node): Node[] => {
  const parts = TEXTS.has(node.type) ? [] : partsOf(node);

  return parts.length === 0 ? [node] : parts.flatMap(tokensOf);
};

// The smallest parts of a node, also those of its texts.
const leavesOf = (node: Node): Node[] => {
  const parts = partsOf(node);

  return parts.length === 0 ? [node] : parts.flatMap(leavesOf);
};

const childOf = (node: Node, type: string): Node | undefined =>
  partsOf(node).find((each) => each.type === type);

const isCharacter = (code: number): boolean =>
  code <= LAST_CHARACTER && !(code >= 0xd8_00 && code <= 0xdf_ff);

/**
 * What Terraform refuses in a file that the grammar takes: its reader minds where lines end. Null when there is
 * nothing.
 */
export const refusedIn = (root: Node, text: string): Refused | null => {
  // What stands between two places, with spaces instead of comments.
  const between = (from: number, to: number): string =>
    text
      .slice(from, to)
      .replace(/\/\*[^]*?\*\/|(?:#|\/\/)[^\n]*/g, (comment) =>
        ' '.repeat(comment.length),
      );
  const hasLineEnd = (from: number, to: number): boolean =>
    between(from, to).includes('\n');

  // The first of the tokens that begins a line although the one before it has to go on, outside of brackets.
  const broken = (tokens: readonly Node[]): Refused | null => {
    let depth = 0;

    for (const [at, each] of tokens.entries()) {
      const previous = itemAt(tokens, at - 1);

      if (
        previous &&
        depth === 0 &&
        hasLineEnd(previous.endIndex, each.startIndex)
      ) {
        return { at: each.startIndex };
      }
      if (/^[([{]$/.test(each.text)) {
        depth += 1;
      }
      if (/^[)\]}]$/.test(each.text)) {
        depth -= 1;
      }
    }

    return null;
  };

  const refusedBody = (
    body: Node | undefined,
    around: { readonly opens: Node; readonly closes: Node } | null,
  ): Refused | null => {
    const items = body ? partsOf(body) : [];
    const [first] = items as readonly (Node | undefined)[];
    const last = itemAt(items, items.length - 1);
    const names = new Set<string>();

    for (const [at, each] of items.entries()) {
      const previous = itemAt(items, at - 1);
      const name =
        each.type === 'attribute' ? childOf(each, 'identifier')?.text : null;

      if (previous && !hasLineEnd(previous.endIndex, each.startIndex)) {
        return { at: each.startIndex };
      }
      if (typeof name === 'string') {
        if (names.has(name)) {
          return {
            at: each.startIndex,
            why: `sets \`${name}\` more than once in the same block`,
          };
        }
        names.add(name);
      }
    }

    if (!around || !first || !last) {
      return null;
    }

    const isSpread = hasLineEnd(around.opens.endIndex, first.startIndex);
    const isClosedBelow = hasLineEnd(last.endIndex, around.closes.startIndex);

    // On one line a block holds one attribute.
    return isSpread === isClosedBelow &&
      (isSpread || (items.length === 1 && first.type === 'attribute'))
      ? null
      : { at: around.closes.startIndex };
  };

  const refusedText = (node: Node): Refused | null => {
    if (
      node.type === 'template_interpolation' &&
      !childOf(node, 'expression')
    ) {
      return { at: node.startIndex };
    }
    if (node.type === 'heredoc_template') {
      const marker = childOf(node, 'heredoc_identifier')?.endIndex ?? 0;

      return /^\r?\n/.test(text.slice(marker, marker + 2))
        ? null
        : { at: marker };
    }
    if (
      node.type !== 'template_literal' ||
      !(node.parent && TEXTS.has(node.parent.type)) ||
      node.parent.type === 'heredoc_template'
    ) {
      return null;
    }

    if (/[\r\n]/.test(node.text)) {
      return { at: node.startIndex };
    }

    const wrong = [...node.text.matchAll(ESCAPED)].find((each) => {
      const [, short, long] = each as readonly (string | undefined)[];
      const code = short ?? long;

      return code !== undefined && !isCharacter(Number.parseInt(code, 16));
    });

    return wrong ? { at: node.startIndex + wrong.index } : null;
  };

  const refusedNode = (node: Node): Refused | null => {
    switch (node.type) {
      case 'config_file':
        return refusedBody(childOf(node, 'body'), null);
      case 'block': {
        const opens = childOf(node, 'block_start');
        const closes = childOf(node, 'block_end');
        const parts = partsOf(node);
        const header = parts.slice(
          0,
          parts.findIndex((each) => each.type === 'block_start') + 1,
        );
        // The grammar takes a reference in a label for text.
        const worked = header.find(
          (each) =>
            each.type === 'string_lit' &&
            /[$%]\{/.test(each.text.replace(/\$\$\{|%%\{/g, '')),
        );

        return worked
          ? { at: worked.startIndex }
          : opens && closes
            ? (broken(header.flatMap(tokensOf)) ??
              refusedBody(childOf(node, 'body'), { opens, closes }))
            : null;
      }
      case 'attribute':
      case 'object_elem':
        return broken(tokensOf(node));
      case 'object': {
        const elements = partsOf(node).filter(
          (each) => each.type === 'object_elem',
        );
        const crowded = elements.find((each, at) => {
          const previous = itemAt(elements, at - 1);

          return (
            previous !== undefined &&
            !hasLineEnd(previous.endIndex, each.startIndex) &&
            !between(previous.endIndex, each.startIndex).includes(',')
          );
        });

        return crowded ? { at: crowded.startIndex } : null;
      }
      default:
        return refusedText(node);
    }
  };

  const search = (node: Node): Refused | null => {
    const here = refusedNode(node);

    if (here) {
      return here;
    }
    for (const each of partsOf(node)) {
      const within = search(each);

      if (within) {
        return within;
      }
    }

    return null;
  };

  // A carriage return alone ends no line.
  let end = 0;

  for (const next of [...leavesOf(root), null]) {
    const found = /\r(?!\n)/.exec(
      between(end, next?.startIndex ?? text.length),
    );

    if (found) {
      return { at: end + found.index };
    }
    end = next?.endIndex ?? end;
  }

  return search(root);
};
