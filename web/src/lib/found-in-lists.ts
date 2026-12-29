const FOUND_AT_MOST = 5;

const wordsOf = (search: string): string[] =>
  search.toLowerCase().split(/\s+/).filter(Boolean);

// The server's answer to a search, then what the lists saved in this browser hold. Offline only the second part is there.
export const foundInLists = <Item extends { readonly id: string }>(
  search: string,
  {
    server = [],
    saved = [],
    textOf,
  }: {
    readonly server?: readonly Item[];
    readonly saved?: readonly Item[];
    readonly textOf: (item: Item) => string;
  },
): Item[] => {
  const words = wordsOf(search);
  const answered = new Set(server.map((item) => item.id));
  const matches = (item: Item): boolean => {
    const text = textOf(item).toLowerCase();

    return words.length > 0 && words.every((word) => text.includes(word));
  };

  return [
    ...server,
    ...saved
      .filter((item) => !answered.has(item.id) && matches(item))
      .slice(0, Math.max(0, FOUND_AT_MOST - server.length)),
  ];
};
