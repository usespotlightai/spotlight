import type { ASTNode } from '@marcbachmann/cel-js';
import { ExpressionStoppedError } from '@platform/expressions/expression.errors';
import { fieldOf } from '@platform/json/field-of';

/**
 * What one call or one answer of an expression may be large. The time limit cannot stop a single native call, and it
 * does not count what is done with the answer afterwards. No ordinary integration or hook comes near these.
 */
const REACH = {
  /** The length of the text that is searched, times the length of what it is searched for. */
  search: 2 ** 28,
  /** Characters of a pattern. Building one takes far longer than its length, and nothing can stop it. */
  pattern: 4_000,
  /** Characters or bytes of a text that is read as a whole into parts. An answer of a service has at most as many. */
  whole: 4 * 1024 * 1024,
  /** Characters of a duration, which are read as one number. */
  duration: 100,
  /** Values in an answer, each counted where it occurs. */
  parts: 100_000,
  depth: 64,
  /** Characters and bytes of all texts in an answer or a request, and of a text that is put together. A delivery has at most 64 MB. */
  text: 70_000_000,
} as const;

const SEARCHES = new Set([
  'contains',
  'indexOf',
  'lastIndexOf',
  'matches',
  'split',
]);

const JSON_READERS = new Set(['json', 'parseJson']);

const WHOLE_READERS = new Set([
  ...JSON_READERS,
  'split',
  'hex',
  'base64',
  'lowerAscii',
  'upperAscii',
]);

const JOINERS = new Set(['+', 'join']);

const LIMITED = new Set([
  ...SEARCHES,
  ...WHOLE_READERS,
  ...JOINERS,
  'duration',
]);

const counted = (many: number): string => many.toLocaleString('en-US');

const sizeOf = (value: unknown): number =>
  typeof value === 'string' || value instanceof Uint8Array ? value.length : 0;

const joinedBy = (texts: unknown, between: unknown): readonly unknown[] =>
  Array.isArray(texts)
    ? texts.flatMap((each: unknown) => [each, between]).slice(0, -1)
    : [];

/** Refuses to put together a text that is longer than any that comes in. */
export const limitJoined = (texts: readonly unknown[]): void => {
  const size = texts.reduce<number>((sum, each) => sum + sizeOf(each), 0);

  if (size > REACH.text) {
    throw ExpressionStoppedError.tooLarge(
      `puts together a text of ${counted(size)} characters, and the most is ${counted(REACH.text)}`,
    );
  }
};

const withinReach = (name: string, args: readonly unknown[]): void => {
  const [read, wanted] = args;

  if (SEARCHES.has(name) && sizeOf(read) * sizeOf(wanted) > REACH.search) {
    throw ExpressionStoppedError.tooLarge(
      `searches ${counted(sizeOf(read))} characters for ${counted(sizeOf(wanted))}, which is more than it may`,
    );
  }

  if (name === 'matches' && sizeOf(wanted) > REACH.pattern) {
    throw ExpressionStoppedError.tooLarge(
      `has a pattern of ${counted(sizeOf(wanted))} characters, and the most is ${counted(REACH.pattern)}`,
    );
  }

  if (WHOLE_READERS.has(name) && sizeOf(read) > REACH.whole) {
    throw ExpressionStoppedError.tooLarge(
      `reads a ${JSON_READERS.has(name) ? 'JSON text' : 'text'} of ${counted(sizeOf(read))} characters, and the most is ${counted(REACH.whole)}`,
    );
  }

  if (name === 'duration' && sizeOf(read) > REACH.duration) {
    throw ExpressionStoppedError.tooLarge(
      `reads a duration of ${counted(sizeOf(read))} characters, and the most is ${REACH.duration}`,
    );
  }

  if (JOINERS.has(name)) {
    limitJoined(name === '+' ? args : joinedBy(read, wanted));
  }
};

const compiles = (pattern: string): boolean => {
  try {
    return new RegExp(pattern) instanceof RegExp;
  } catch {
    return false;
  }
};

// The engine says of every pattern that fails that it is invalid, also of one that ran out of room on a long text.
const ranOutOfRoom = (error: unknown, args: readonly unknown[]): boolean =>
  fieldOf(error, 'code') === 'invalid_regular_expression' &&
  typeof args[1] === 'string' &&
  compiles(args[1]);

// A function has its values in one list, an operator has them one by one.
type Handle = (...given: readonly unknown[]) => unknown;

type Evaluate = (engine: unknown, node: object, scope: unknown) => unknown;

/** What the engine keeps at each call and does not declare. */
interface EngineCall {
  readonly meta: { readonly evaluate: Evaluate };
  setMeta(key: 'evaluate', evaluate: Evaluate): unknown;
  handle?: Handle;
}

const isEngineCall = (node: object): node is EngineCall =>
  typeof fieldOf(fieldOf(node, 'meta'), 'evaluate') === 'function' &&
  typeof Reflect.get(node, 'setMeta') === 'function';

const limited = (node: ASTNode, name: string): void => {
  if (!isEngineCall(node)) {
    throw new Error('The expression engine calls its functions another way');
  }

  const { evaluate } = node.meta;
  let handled: Handle | undefined;

  node.setMeta('evaluate', (engine, at, scope) => {
    // The engine sets the handle when it checks the types, before the first evaluation.
    if (node.handle !== undefined && node.handle !== handled) {
      const handle = node.handle;

      handled = (...given) => {
        const args = Array.isArray(given[0]) && name !== '+' ? given[0] : given;
        withinReach(name, args);

        try {
          return handle(...given);
        } catch (error) {
          throw ranOutOfRoom(error, args)
            ? ExpressionStoppedError.tooLarge(
                `has a pattern that ran out of room on ${counted(sizeOf(args[0]))} characters`,
              )
            : error;
        }
      };
      node.handle = handled;
    }

    return evaluate(engine, at, scope);
  });
};

const isNode = (value: unknown): value is ASTNode =>
  typeof fieldOf(value, 'op') === 'string';

const childrenOf = (args: unknown): readonly ASTNode[] => {
  if (Array.isArray(args)) {
    return args.flatMap(childrenOf);
  }

  return isNode(args) ? [args] : [];
};

/** Has each call of a function that a time limit cannot stop refuse what is too large for it. */
export const limitCalls = (node: ASTNode): void => {
  const name =
    node.op === 'call' || node.op === 'rcall' ? node.args[0] : node.op;

  if (LIMITED.has(name)) {
    limited(node, name);
  }

  childrenOf(node.args).forEach(limitCalls);
};

const partsIn = (value: object): readonly unknown[] => {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;

    return items;
  }

  if (value instanceof Map) {
    const entries: ReadonlyMap<unknown, unknown> = value;

    return [...entries.keys(), ...entries.values()];
  }

  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null
    ? Object.values<unknown>({ ...value })
    : [];
};

/** Refuses an answer that would keep whoever writes, stores or compares it busy. The same value at two places counts twice. */
export const limitAnswer = (answer: unknown): void => {
  let parts = 0;
  let text = 0;

  const walk = (value: unknown, depth: number): void => {
    parts += 1;
    text += sizeOf(value);

    if (parts > REACH.parts || depth > REACH.depth) {
      throw ExpressionStoppedError.tooLarge(
        depth > REACH.depth
          ? `answers with a value nested deeper than ${REACH.depth} levels`
          : `answers with more than ${counted(REACH.parts)} values`,
      );
    }

    if (text > REACH.text) {
      throw ExpressionStoppedError.tooLarge(
        `answers with more than ${counted(REACH.text)} characters`,
      );
    }

    if (
      typeof value === 'object' &&
      value !== null &&
      !(value instanceof Uint8Array)
    ) {
      for (const each of partsIn(value)) {
        walk(each, depth + 1);
      }
    }
  };

  walk(answer, 0);
};
