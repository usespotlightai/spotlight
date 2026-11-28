import { canonicalJson } from '@shared-kernel/domain/canonical-json';

const unsetIfEmpty = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 0 ? undefined : value;

export const sameField = (
  one: unknown,
  other: unknown,
  options: { readonly emptyIsUnset?: boolean } = {},
): boolean => {
  const read = options.emptyIsUnset ? unsetIfEmpty : (value: unknown) => value;

  return canonicalJson(read(one)) === canonicalJson(read(other));
};
