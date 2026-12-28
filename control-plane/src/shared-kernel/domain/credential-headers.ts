// The headers by which a service knows that a request comes from Spotlight, or with which it calls back.
const NAMES: readonly string[] = [
  'authorization',
  'spotlight-callback-token',
  'webhook-signature',
];

// Anything shorter would take words out of an answer that have nothing to do with it.
const SHORTEST = 8;

export const isCredentialHeader = (name: string): boolean =>
  NAMES.includes(name.toLowerCase());

/** Their values, each also without the scheme before it: "Bearer x" and "x", "v1,x" and "x". */
export const credentialsIn = (
  headers: Readonly<Record<string, string>>,
): readonly string[] =>
  Object.entries(headers)
    .filter(([name]) => isCredentialHeader(name))
    .flatMap(([, value]) => [value, value.replace(/^\w+[ ,]/, '')])
    .filter((value) => value.length >= SHORTEST);
