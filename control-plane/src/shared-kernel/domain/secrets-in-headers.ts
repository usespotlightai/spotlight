// Anything shorter would take words out of an answer that have nothing to do with it.
const SHORTEST = 8;

/** The values of the headers with these names, each also without the scheme before it: "Bearer x" and "x", "v1,x" and "x". */
export const secretsInHeaders = (
  headers: Readonly<Record<string, string>>,
  names: readonly string[],
): readonly string[] => {
  const confidential = new Set(names.map((each) => each.toLowerCase()));

  return Object.entries(headers)
    .filter(([name]) => confidential.has(name.toLowerCase()))
    .flatMap(([, value]) => [value, value.replace(/^\w+[ ,]/, '')])
    .filter((value) => value.length >= SHORTEST);
};
