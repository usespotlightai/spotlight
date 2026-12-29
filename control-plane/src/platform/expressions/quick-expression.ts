import type { ASTNode } from '@marcbachmann/cel-js';

const isWritten = (node: ASTNode): boolean => node.op === 'value';

/** A value that is written out or found by its name, in as many steps as names are written. */
const isRead = (node: ASTNode): boolean =>
  isWritten(node) ||
  node.op === 'id' ||
  (node.op === '.' && isRead(node.args[0])) ||
  (node.op === '[]' && isRead(node.args[0]) && isWritten(node.args[1]));

const isWrittenList = (node: ASTNode): boolean =>
  node.op === 'list' && node.args.every(isWritten);

const isPresence = (node: ASTNode): boolean =>
  node.op === 'call' && node.args[0] === 'has' && node.args[1].every(isRead);

// Looks at no more of the text than is written out.
const isTextEdge = (node: ASTNode): boolean =>
  node.op === 'rcall' &&
  (node.args[0] === 'startsWith' || node.args[0] === 'endsWith') &&
  isRead(node.args[1]) &&
  node.args[2].every(isWritten);

const isComparison = (node: ASTNode): boolean =>
  (node.op === '==' ||
    node.op === '!=' ||
    node.op === '<' ||
    node.op === '<=' ||
    node.op === '>' ||
    node.op === '>=') &&
  node.args.every(isRead) &&
  node.args.some(isWritten);

const isCondition = (node: ASTNode): boolean =>
  isRead(node) ||
  isPresence(node) ||
  isTextEdge(node) ||
  isComparison(node) ||
  (node.op === 'in' && isRead(node.args[0]) && isWrittenList(node.args[1])) ||
  (node.op === '!_' && isCondition(node.args)) ||
  ((node.op === '&&' || node.op === '||') && node.args.every(isCondition));

// With one text in it, a sum can only be a text. A sum of lists would copy them.
const partOf = (node: ASTNode): 'text' | 'read' | 'other' => {
  if (node.op !== '+') {
    return node.op === 'value' && typeof node.args === 'string'
      ? 'text'
      : isRead(node)
        ? 'read'
        : 'other';
  }

  const parts = node.args.map(partOf);

  return parts.includes('text') && !parts.includes('other') ? 'text' : 'other';
};

/**
 * Whether an expression takes few steps for each character it is written with, as long as what it reads is sanitized:
 * no pattern, no loop, no function that goes through a text or a list, and nothing of the input compared with something else of the input. Of a value that
 * is nested very deep, the engine needs long to say that its type is wrong.
 */
export const isQuick = (node: ASTNode): boolean =>
  node.op === '?:'
    ? isCondition(node.args[0]) &&
      isQuick(node.args[1]) &&
      isQuick(node.args[2])
    : isCondition(node) || partOf(node) === 'text';
