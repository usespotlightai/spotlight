const REDACTED = '[secret]';

export type Redact = (text: string) => string;

const lowerHex = (text: string): string =>
  text.replace(/%[0-9A-F]{2}/g, (escaped) => escaped.toLowerCase());

const inJson = (value: string): string => JSON.stringify(value).slice(1, -1);

const spellingsOf = (value: string): readonly string[] => {
  const escaped = [
    encodeURIComponent(value),
    new URLSearchParams({ v: value }).toString().slice(2),
  ];

  return [
    ...new Set([
      value,
      inJson(value),
      inJson(value).replaceAll('/', '\\/'),
      ...escaped,
      ...escaped.map(lowerHex),
    ]),
  ].filter((each) => each !== '');
};

/** Takes these secrets out of a text, however JSON or an address spells them. */
export const redacting = (secrets: readonly string[]): Redact => {
  const spellings = secrets
    .flatMap(spellingsOf)
    .sort((one, other) => other.length - one.length);

  return (text) =>
    spellings.reduce(
      (redacted, spelling) => redacted.split(spelling).join(REDACTED),
      text,
    );
};

/** The same for each text in a value, the names of its fields included. */
export const redactedIn = (redact: Redact, value: unknown): unknown => {
  if (typeof value === 'string') {
    return redact(value);
  }

  if (Array.isArray(value)) {
    return value.map((each) => redactedIn(redact, each));
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [
        redact(key),
        redactedIn(redact, each),
      ]),
    );
  }

  return value;
};
