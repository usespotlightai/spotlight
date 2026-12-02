// The server's search rule: each word of the request's `search`, in any case, is in
// one of the texts. No search holds everything.
export const searchHolds = (
  request: Request,
  ...texts: readonly (string | null)[]
): boolean => {
  const words = (new URL(request.url).searchParams.get('search') ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const known = texts.flatMap((text) =>
    text === null ? [] : [text.toLowerCase()],
  );

  return words.every((word) => known.some((text) => text.includes(word)));
};
