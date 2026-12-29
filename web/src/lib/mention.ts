import type { AgentLook } from '@/lib/agent-avatar';

/** Somebody a message can name with an @. */
export type Mention = {
  readonly id: string;
  readonly name: string;
} & (
  | { readonly kind: 'agent'; readonly look: AgentLook }
  | { readonly kind: 'person'; readonly image: string | null }
);

const SHOWN = 8;

// Not after a letter or digit, as in an email address.
const TYPED = /(?:^|[^\p{L}\p{N}_@/.])@([\p{L}\p{M}\p{N}-]*)$/u;

/** The name being typed at the end of the text, or null where there is none. */
export const typedMention = (text: string): string | null =>
  TYPED.exec(text)?.[1] ?? null;

const folded = (name: string): string => name.normalize('NFC').toLowerCase();

/** Those with a word that starts as typed: agents first, then people. */
export const mentionsFor = (
  typed: string,
  among: readonly Mention[],
): readonly Mention[] => {
  const matching = among.filter((each) =>
    folded(each.name)
      .split(/\s+/)
      .some((word) => word.startsWith(folded(typed))),
  );

  return [
    ...matching.filter((each) => each.kind === 'agent'),
    ...matching.filter((each) => each.kind === 'person'),
  ].slice(0, SHOWN);
};

const FENCED = /```[\s\S]*?(?:```|$)/g;

// What somebody else wrote.
const QUOTED = /^[ \t]*>.*$/gm;

const INLINE = /`[^`\n]*`/g;

// Not after a letter or digit, as in an email address.
const NAMING = /(?<![\p{L}\p{N}_.])@/gu;

// As in @juno.smith or @juno-smith.
const continues = (rest: string, name: string): boolean =>
  /^[._-]?[\p{L}\p{N}]/u.test(rest.slice(name.length));

const firstNameOf = (name: string): string => name.split(/\s+/)[0] ?? name;

/** Whether the text names one of them with an @: by the full name, or by a first name that only one of them has.
 *  Keep in step with `mentioned` in the control plane, which decides whom a message reaches. */
export const mentionsAny = (
  text: string,
  among: readonly Mention[],
): boolean => {
  const prose = text
    .replace(FENCED, ' ')
    .replace(QUOTED, ' ')
    .replace(INLINE, ' ');

  return [...prose.matchAll(NAMING)].some(({ index }) => {
    const rest = prose.slice(index + 1).toLowerCase();
    const named = (name: string): boolean =>
      name !== '' &&
      rest.startsWith(name.toLowerCase()) &&
      !continues(rest, name);

    return (
      among.some((each) => named(each.name)) ||
      among.filter((each) => named(firstNameOf(each.name))).length === 1
    );
  });
};
