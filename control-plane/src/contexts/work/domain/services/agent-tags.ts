const NAME = String.raw`\p{L}[\p{L}\p{M}\p{N}-]*`;

// A name after an @ or after the word ask, as in @Juno or ask Juno. An address such as ada@example.com has none, and so has the code of an account, such as <@U0APP>.
const TAGGED = new RegExp(
  String.raw`(?<![\p{L}\p{N}_@/.<-])(?:@|ask\s+@?)(${NAME})`,
  'giu',
);

const LEADING = new RegExp(
  String.raw`^\s*(?:@|ask\s+@?)(${NAME})[\s,:]*`,
  'iu',
);

const folded = (name: string): string => name.normalize('NFC').toLowerCase();

// Shown code is quoted, not said.
const spoken = (text: string): string =>
  text.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');

export const AgentTags = {
  /** The words of a message that can name an agent, in their order. Each counts once, whatever its case. */
  namesIn(text: string): readonly string[] {
    const named = [...spoken(text).matchAll(TAGGED)].flatMap(
      (each) => each[1] ?? [],
    );

    return named.filter(
      (each, at) =>
        named.findIndex((other) => folded(other) === folded(each)) === at,
    );
  },

  /** What the message says after the tags at its start. */
  withoutLeading(text: string, names: readonly string[]): string {
    const known = new Set(names.map(folded));
    const leading = LEADING.exec(text);
    const name = leading?.[1];

    return leading && name !== undefined && known.has(folded(name))
      ? AgentTags.withoutLeading(text.slice(leading[0].length), names)
      : text.trim();
  },
};
