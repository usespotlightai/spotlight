const byText = (one: string, other: string): number =>
  one < other ? -1 : one > other ? 1 : 0;

const isPlainObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

const toJsonOf = (value: object): (() => unknown) | null => {
  const toJson: unknown = Reflect.get(value, 'toJSON');

  return typeof toJson === 'function'
    ? (): unknown => toJson.call(value)
    : null;
};

const ownTextOf = (value: object): string | null => {
  const toString: unknown = Reflect.get(value, 'toString');

  if (
    typeof toString !== 'function' ||
    toString === Object.prototype.toString
  ) {
    return null;
  }

  const text: unknown = toString.call(value);

  return typeof text === 'string' ? text : null;
};

const nameOf = (value: object): string => {
  const prototype: unknown = Object.getPrototypeOf(value);

  return typeof prototype === 'object' && prototype !== null
    ? prototype.constructor.name
    : '';
};

const sorted = (fields: readonly (readonly [string, string])[]): string =>
  [...fields]
    .sort(([one], [other]) => byText(one, other))
    .map(([key, each]) => `${key}:${each}`)
    .join(',');

const listed = (value: unknown): string => written(value) ?? 'null';

const objectText = (value: object): string => {
  if (Array.isArray(value)) {
    return `[${value.map(listed).join(',')}]`;
  }

  if (value instanceof Uint8Array) {
    return `bytes(${JSON.stringify(Buffer.from(value).toString('base64'))})`;
  }

  if (value instanceof Date) {
    return `timestamp(${value.getTime()})`;
  }

  if (value instanceof Map) {
    const entries = [...value.entries()].map(
      ([key, each]: [unknown, unknown]) => [listed(key), listed(each)] as const,
    );

    return `map{${sorted(entries)}}`;
  }

  const toJson = toJsonOf(value);

  if (toJson) {
    return listed(toJson());
  }

  if (isPlainObject(value)) {
    return fieldsText(value);
  }

  const text = ownTextOf(value);

  return text === null
    ? `${nameOf(value)}${fieldsText(value)}`
    : `${nameOf(value)}(${JSON.stringify(text)})`;
};

const fieldsText = (value: object): string => {
  const fields = Object.entries(value).flatMap(
    ([key, each]: [string, unknown]) => {
      const text = written(each);

      return text === undefined ? [] : [[JSON.stringify(key), text] as const];
    },
  );

  return `{${sorted(fields)}}`;
};

const written = (value: unknown): string | undefined => {
  if (value === null) {
    return 'null';
  }

  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? JSON.stringify(value) : String(value);
  }

  if (typeof value === 'bigint') {
    return `${value}n`;
  }

  return typeof value === 'object' ? objectText(value) : undefined;
};

export const canonicalJson = (value: unknown): string => listed(value);
