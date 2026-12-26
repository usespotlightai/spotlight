import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

type Hint = string | { readonly [field: string]: Hint };

export type Shape = { readonly [field: string]: Hint };

const PRIMITIVES = new Set([
  'string',
  'int',
  'uint',
  'double',
  'bool',
  'bytes',
  'dyn',
]);

const MAP_KEYS = new Set(['string', 'int', 'uint', 'bool']);

const LINE_END = /[\n\r\u2028\u2029]/;

const inBrackets = (type: string, of: 'list' | 'map'): string | null =>
  type.startsWith(`${of}<`) && type.endsWith('>')
    ? type.slice(of.length + 1, -1)
    : null;

const namedType = (written: string): string | null => {
  const type = written.trim();

  return type === '' || LINE_END.test(type) ? null : type;
};

const listed = (type: string): string | null => {
  const inner = inBrackets(type, 'list');

  return inner === null ? null : namedType(inner);
};

const mapped = (
  type: string,
): { readonly key: string; readonly value: string } | null => {
  const inner = inBrackets(type, 'map');
  const comma = inner?.indexOf(',') ?? -1;

  if (inner === null || comma === -1) {
    return null;
  }

  const key = inner.slice(0, comma).trim();
  const value = namedType(inner.slice(comma + 1));

  return key === '' || /[<>]/.test(key) || value === null
    ? null
    : { key, value };
};

// Far deeper than anybody writes a type, and shallow enough to read at once.
const DEEPEST = 32;

export const typeProblem = (
  written: string,
  known: ReadonlySet<string>,
): string | null => {
  let type = written.trim();

  for (let level = 0; level <= DEEPEST; level += 1) {
    if (PRIMITIVES.has(type) || known.has(type)) {
      return null;
    }

    const map = mapped(type);

    if (map && !MAP_KEYS.has(map.key)) {
      return `keys a map by ${map.key}. A map key must be string, int, uint or bool`;
    }

    const inner = listed(type) ?? map?.value;

    if (inner === undefined) {
      return `is not a type that a check knows. Please write string, int, double, bool, bytes, dyn, list<…>, map<string, …> or a name under types`;
    }

    type = inner;
  }

  return `nests lists and maps more than ${DEEPEST} levels deep`;
};

const namesIn = (hint: Hint, into: Set<string>): Set<string> => {
  if (typeof hint === 'string') {
    for (const found of hint.matchAll(/[A-Za-z][A-Za-z0-9]*/g)) {
      if (
        !PRIMITIVES.has(found[0]) &&
        found[0] !== 'list' &&
        found[0] !== 'map'
      ) {
        into.add(found[0]);
      }
    }
  } else {
    for (const each of Object.values(hint)) {
      namesIn(each, into);
    }
  }

  return into;
};

export const hintProblems = (
  shape: Shape,
  at: FieldPath,
  known: ReadonlySet<string>,
): { at: FieldPath; reason: string }[] =>
  Object.entries(shape).flatMap(([field, hint]) => {
    if (typeof hint !== 'string') {
      return hintProblems(hint, at.to(field), known);
    }

    const reason = typeProblem(hint, known);
    return nonEmpty(reason) ? [{ at: at.to(field), reason }] : [];
  });

export const orderedTypes = (
  types: Readonly<Record<string, Shape>>,
): { order: string[]; cycle: string | null } => {
  const order: string[] = [];
  const done = new Set<string>();
  const doing = new Set<string>();
  let cycle: string | null = null;

  const visit = (name: string): void => {
    if (done.has(name) || nonEmpty(cycle)) {
      return;
    }
    if (doing.has(name)) {
      cycle = name;
      return;
    }

    doing.add(name);
    for (const named of namesIn(types[name], new Set())) {
      if (named in types) {
        visit(named);
      }
    }
    doing.delete(name);
    done.add(name);
    order.push(name);
  };

  for (const name of Object.keys(types)) {
    visit(name);
  }

  return { order, cycle };
};
