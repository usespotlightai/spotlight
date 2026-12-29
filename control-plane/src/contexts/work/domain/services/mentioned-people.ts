import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export interface NamedPerson {
  readonly id: UserId;
  readonly name: string;
}

const FENCED = /```[\s\S]*?(?:```|$)/g;

// What somebody else wrote.
const QUOTED = /^[ \t]*>.*$/gm;

const INLINE = /`[^`\n]*`/g;

// Not after a letter or digit, as in an email address.
const MENTION = /(?<![\p{L}\p{N}_.])@/gu;

// As in @juno.smith or @juno-smith.
const continues = (rest: string, name: string): boolean =>
  /^[._-]?[\p{L}\p{N}]/u.test(rest.slice(name.length));

const firstNameOf = (name: string): string => name.split(/\s+/)[0] ?? name;

// Those a text names with an @, in the order it does: by the full name, or by a first name that only one of them has.
// Keep in step with `mentionsAny` in the web app, which tells a tag from an answer before it is sent.
export const mentioned = <
  T extends { readonly id: { readonly value: string }; readonly name: string },
>(
  text: string,
  among: readonly T[],
): readonly T[] => {
  const prose = text
    .replace(FENCED, ' ')
    .replace(QUOTED, ' ')
    .replace(INLINE, ' ');
  const longestFirst = [...among].sort(
    (one, other) => other.name.length - one.name.length,
  );
  const found = new Map<string, T>();

  for (const { index } of prose.matchAll(MENTION)) {
    const rest = prose.slice(index + 1).toLowerCase();
    const named = (name: string): boolean =>
      name !== '' &&
      rest.startsWith(name.toLowerCase()) &&
      !continues(rest, name);
    const full = longestFirst.find((each) => named(each.name));
    const first = among.filter((each) => named(firstNameOf(each.name)));
    const one = full ?? (first.length === 1 ? first[0] : undefined);

    if (one && !found.has(one.id.value)) {
      found.set(one.id.value, one);
    }
  }

  return [...found.values()];
};

export const mentionedPeople = (
  text: string,
  people: readonly NamedPerson[],
): readonly UserId[] => mentioned(text, people).map((each) => each.id);
