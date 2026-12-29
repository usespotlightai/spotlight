import { isBlock } from '@replays/domain/value-objects/block-shape';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { joinedAccents } from '@shared-kernel/domain/joined-accents';

const unsetIfEmpty = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 0 ? undefined : value;

// Joined before the texts are escaped and the keys sorted.
const withJoinedAccents = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return joinedAccents(value);
  }
  if (Array.isArray(value)) {
    return value.map(withJoinedAccents);
  }

  return isBlock(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, each]) => [
          joinedAccents(key),
          withJoinedAccents(each),
        ]),
      )
    : value;
};

// The values are plain JSON, as a station block has them.
export const sameField = (
  one: unknown,
  other: unknown,
  options: { readonly emptyIsUnset?: boolean } = {},
): boolean => {
  const read = options.emptyIsUnset ? unsetIfEmpty : (value: unknown) => value;
  const textOf = (value: unknown): string =>
    canonicalJson(withJoinedAccents(read(value)));

  return textOf(one) === textOf(other);
};

// A proposed block in the form its fingerprint can be compared in. A field that says what the seed says keeps the seed's form, or its hash would take it for a change; any other has its accents joined, as Terraform applies it.
export const inTheFormOf = (seed: StationBlock, proposed: unknown): unknown => {
  if (!isBlock(proposed)) {
    return proposed;
  }

  const was = seed.value;

  return Object.fromEntries(
    Object.entries(proposed).map(([field, value]) => [
      field,
      was[field] !== undefined && sameField(value, was[field])
        ? was[field]
        : withJoinedAccents(value),
    ]),
  );
};
