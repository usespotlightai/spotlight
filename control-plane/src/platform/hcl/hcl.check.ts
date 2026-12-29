import type { HclNode } from '@platform/hcl/hcl.tree';
import { itemAt } from '@shared-kernel/domain/item-at';

interface Refused {
  readonly at: number;
  // What is wrong, where a name helps.
  readonly why?: string;
}

const LAST_CHARACTER = 0x10_ff_ff;

const ESCAPED = /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|[^])/g;

const TEXTS = new Set(['heredoc_template', 'quoted_template', 'string_lit']);

// What has to go on in the same line, outside of brackets: an attribute, an element of an object, or what stands in
// front of the body of a block.
interface Stretch {
  // Of the brackets that are open.
  depth: number;
  // Where the last token ended.
  end: number | null;
}

const STRETCHES = new Set(['attribute', 'block', 'object_elem']);

const partsOf = (node: HclNode): HclNode[] =>
  node.children.filter((each) => each.type !== 'comment');

const childOf = (node: HclNode, type: string): HclNode | undefined =>
  partsOf(node).find((each) => each.type === type);

const isCharacter = (code: number): boolean =>
  code <= LAST_CHARACTER && !(code >= 0xd8_00 && code <= 0xdf_ff);

/**
 * What Terraform refuses in a file that the grammar takes: its reader minds where lines end. Null when there is
 * nothing. It goes through the file once.
 */
export const refusedIn = (root: HclNode, text: string): Refused | null => {
  // What stands between two places, with spaces instead of comments.
  const between = (from: number, to: number): string =>
    text
      .slice(from, to)
      .replace(/\/\*[^]*?\*\/|(?:#|\/\/)[^\n]*/g, (comment) =>
        ' '.repeat(comment.length),
      );
  const hasLineEnd = (from: number, to: number): boolean =>
    between(from, to).includes('\n');

  const refusedBody = (
    body: HclNode | undefined,
    around: { readonly opens: HclNode; readonly closes: HclNode } | null,
  ): Refused | null => {
    const items = body ? partsOf(body) : [];
    const [first] = items as readonly (HclNode | undefined)[];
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

  const refusedText = (node: HclNode): Refused | null => {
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

  const refusedNode = (node: HclNode): Refused | null => {
    switch (node.type) {
      case 'config_file':
        return refusedBody(childOf(node, 'body'), null);
      case 'block': {
        const opens = childOf(node, 'block_start');
        const closes = childOf(node, 'block_end');
        // The grammar takes a reference in a label for text.
        const worked = partsOf(node).find(
          (each) =>
            each.type === 'string_lit' &&
            /[$%]\{/.test(each.text.replace(/\$\$\{|%%\{/g, ' ')),
        );

        return worked
          ? { at: worked.startIndex }
          : opens && closes
            ? refusedBody(childOf(node, 'body'), { opens, closes })
            : null;
      }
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

  const stretches: Stretch[] = [];
  // Of the last part that has no parts.
  let end = 0;

  // A token that begins a line although the one before it has to go on.
  const refusedToken = ({ startIndex, endIndex, type }: HclNode) => {
    const stretch = itemAt(stretches, stretches.length - 1);

    if (!stretch) {
      return null;
    }

    const isBroken =
      stretch.depth === 0 &&
      stretch.end !== null &&
      hasLineEnd(stretch.end, startIndex);

    // A text is one token, whatever it holds.
    if (!TEXTS.has(type) && endIndex - startIndex === 1) {
      const sign = text.charAt(startIndex);

      stretch.depth += '([{'.includes(sign) ? 1 : ')]}'.includes(sign) ? -1 : 0;
    }
    stretch.end = endIndex;

    return isBroken ? { at: startIndex } : null;
  };

  // A carriage return alone ends no line.
  const refusedGap = (from: number, to: number): Refused | null => {
    const found = /\r(?!\n)/.exec(between(from, to));

    return found ? { at: from + found.index } : null;
  };

  const entered = (node: HclNode, isLeaf: boolean): Refused | null => {
    const gap = isLeaf ? refusedGap(end, node.startIndex) : null;

    if (isLeaf) {
      end = node.endIndex;
    }

    return (
      gap ??
      (isLeaf || TEXTS.has(node.type) ? refusedToken(node) : null) ??
      refusedNode(node)
    );
  };

  // What is in a text does not count for what is around it.
  const isApart = ({ type }: HclNode): boolean =>
    STRETCHES.has(type) || TEXTS.has(type);

  // A list instead of calls within calls. Null stands for the end of what is apart.
  const left: (HclNode | null)[] = [root];

  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    if (node === null) {
      const inside = stretches.pop();
      const around = itemAt(stretches, stretches.length - 1);

      if (around && inside && inside.end !== null) {
        around.end = Math.max(around.end ?? 0, inside.end);
      }
      continue;
    }

    const parts = partsOf(node);
    const refused = entered(node, parts.length === 0);

    if (refused) {
      return refused;
    }
    if (parts.length > 0 && isApart(node)) {
      // Nothing is checked in a text, but for the elements of objects in it.
      stretches.push({ depth: TEXTS.has(node.type) ? Infinity : 0, end: null });
      left.push(null);
    }
    for (let at = parts.length - 1; at >= 0; at -= 1) {
      left.push(parts[at]);
    }
  }

  return refusedGap(end, text.length);
};
