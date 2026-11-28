import { evaluate } from '@marcbachmann/cel-js';
import { ExpressionError } from '@platform/expressions/expression.errors';

const classOf = (source: string): unknown => {
  const read: unknown = evaluate(source);

  return typeof read === 'object' && read !== null ? read.constructor : null;
};

const UNSIGNED_INT = classOf('0u');
const DURATION = classOf('duration("0s")');
const TYPE = classOf('type(0)');

const NANOS = 1_000_000_000n;

const isInstance = (value: object, of: unknown): boolean =>
  typeof of === 'function' && value instanceof of;

const integerJson = (value: bigint): number | string => {
  const number = Number(value);

  return Number.isSafeInteger(number) ? number : String(value);
};

const durationJson = (seconds: bigint, nanos: number): string => {
  const total = seconds * NANOS + BigInt(nanos);
  const sign = total < 0n ? '-' : '';
  const size = total < 0n ? -total : total;
  const fraction = String(size % NANOS)
    .padStart(9, '0')
    .replace(/0+$/, '');

  return `${sign}${size / NANOS}${fraction ? `.${fraction}` : ''}s`;
};

const isPlainObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

const celValueJson = (value: object): unknown => {
  if (isInstance(value, UNSIGNED_INT)) {
    const read: unknown = Reflect.get(value, 'value');

    return typeof read === 'bigint' ? integerJson(read) : null;
  }

  if (isInstance(value, DURATION)) {
    const seconds: unknown = Reflect.get(value, 'seconds');
    const nanos: unknown = Reflect.get(value, 'nanos');

    return typeof seconds === 'bigint' && typeof nanos === 'number'
      ? durationJson(seconds, nanos)
      : null;
  }

  if (isInstance(value, TYPE)) {
    const name: unknown = Reflect.get(value, 'name');

    return typeof name === 'string' ? name : null;
  }

  return value;
};

const keyJson = (key: unknown): string =>
  typeof key === 'object' && key !== null
    ? JSON.stringify(celJson(key))
    : String(key);

const mapJson = (value: Map<unknown, unknown>): Record<string, unknown> => {
  const written = new Map<string, unknown>();

  for (const [key, each] of value) {
    const text = keyJson(key);

    if (written.has(text)) {
      throw new ExpressionError(
        'a map',
        `has more than one key written ${JSON.stringify(text)} in JSON`,
      );
    }

    written.set(text, celJson(each));
  }

  return Object.fromEntries(written);
};

const objectJson = (value: object): unknown => {
  if (Array.isArray(value)) {
    return value.map((each: unknown) => celJson(each));
  }

  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString('base64');
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Map) {
    return mapJson(value);
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]: [string, unknown]) => [
        key,
        celJson(each),
      ]),
    );
  }

  return celValueJson(value);
};

export const celJson = (value: unknown): unknown => {
  if (typeof value === 'bigint') {
    return integerJson(value);
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }

  return typeof value === 'object' && value !== null
    ? objectJson(value)
    : value;
};

export const celJsonText = (value: unknown): string =>
  JSON.stringify(celJson(value));
