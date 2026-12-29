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

// The server has the last word: a name in code or a quote tags nobody there.
const TAGGED = /(?<![\p{L}\p{N}_@/.<-])@(\p{L}[\p{L}\p{M}\p{N}-]*)/gu;

/** Whether the text names one of them with an @. */
export const mentionsAny = (
  text: string,
  among: readonly Mention[],
): boolean => {
  const names = new Set(among.map(({ name }) => folded(name)));

  return [...text.matchAll(TAGGED)].some(([, name = '']) =>
    names.has(folded(name)),
  );
};
