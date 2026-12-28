import type { Node } from '@vscode/tree-sitter-wasm';

interface Refused {
  readonly at: number;
}

const LAST_CHARACTER = 0x10_ff_ff;

const ESCAPED = /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|[^])/g;

const isCharacter = (code: number): boolean =>
  code <= LAST_CHARACTER && !(code >= 0xd8_00 && code <= 0xdf_ff);

const partsOf = (node: Node): Node[] =>
  node.children.filter(
    (each): each is Node => each !== null && each.type !== 'comment',
  );

const refusedText = (node: Node): Refused | null => {
  if (
    node.type !== 'template_literal' ||
    (node.parent?.type !== 'quoted_template' &&
      node.parent?.type !== 'string_lit')
  ) {
    return null;
  }

  const wrong = [...node.text.matchAll(ESCAPED)].find((each) => {
    const [, short, long] = each as readonly (string | undefined)[];
    const code = short ?? long;

    return code !== undefined && !isCharacter(Number.parseInt(code, 16));
  });

  return wrong ? { at: node.startIndex + wrong.index } : null;
};

/** What Terraform refuses in a file that the grammar takes. Null when there is nothing. */
export const refusedIn = (node: Node): Refused | null => {
  const here = refusedText(node);

  if (here) {
    return here;
  }
  for (const each of partsOf(node)) {
    const within = refusedIn(each);

    if (within) {
      return within;
    }
  }

  return null;
};
