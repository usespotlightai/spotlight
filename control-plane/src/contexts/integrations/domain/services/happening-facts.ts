import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface Told {
  readonly state: 'raised' | 'resolved';
  readonly correlationKeys: {
    readonly branch: string | null;
    readonly marks: readonly {
      readonly kind: string;
      readonly value: string;
    }[];
  };
  // What the integration states by itself, in place of its marks.
  readonly facts?: Readonly<Record<string, string>>;
}

// The event names the integration already, so slack.channel is the field channel.
const fieldOf = (kind: string): string => kind.slice(kind.indexOf('.') + 1);

export const HappeningFacts = {
  /** What a routine can match of something that happened, by field. */
  of({
    state,
    correlationKeys: { branch, marks },
    facts,
  }: Told): Readonly<Record<string, string>> {
    return {
      state,
      ...(facts ?? {
        ...Object.fromEntries(
          marks.map((each) => [fieldOf(each.kind), each.value]),
        ),
        ...(nonEmpty(branch) ? { branch } : {}),
      }),
    };
  },
};
