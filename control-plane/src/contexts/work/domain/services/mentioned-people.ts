import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export interface NamedPerson {
  readonly id: UserId;
  readonly name: string;
}

const FENCED = /```[\s\S]*?(?:```|$)/g;

const INLINE = /`[^`\n]*`/g;

// Not after a letter or digit, as in an email address.
const MENTION = /(?<![\p{L}\p{N}_.])@/gu;

const continues = (rest: string, name: string): boolean =>
  /^[\p{L}\p{N}]/u.test(rest.slice(name.length));

const firstNameOf = (name: string): string => name.split(/\s+/)[0] ?? name;

// Whom an agent named with an @ in what it wrote: by the full name, or by a first name that only one of them has.
export const mentionedPeople = (
  text: string,
  people: readonly NamedPerson[],
): readonly UserId[] => {
  const prose = text.replace(FENCED, ' ').replace(INLINE, ' ');
  const longestFirst = [...people].sort(
    (one, other) => other.name.length - one.name.length,
  );
  const found = new Map<string, UserId>();

  for (const { index } of prose.matchAll(MENTION)) {
    const rest = prose.slice(index + 1).toLowerCase();
    const named = (name: string): boolean =>
      name !== '' &&
      rest.startsWith(name.toLowerCase()) &&
      !continues(rest, name);
    const full = longestFirst.find((each) => named(each.name));
    const first = people.filter((each) => named(firstNameOf(each.name)));
    const person = full ?? (first.length === 1 ? first[0] : undefined);

    if (person) {
      found.set(person.id.value, person.id);
    }
  }

  return [...found.values()];
};
