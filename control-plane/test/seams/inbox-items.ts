// What the inbox shows of one task, from plain facts about what is on it. Written from the rules that the inbox states, and used both for the
// domain alone and for what the reader finds in a database, so that the two are held to the same words.
const PART_KINDS = [
  'question',
  'failure',
  'memories',
  'proposals',
  'alert',
] as const;

export type PartKind = (typeof PART_KINDS)[number];

export interface PartFacts {
  readonly id: string;
  readonly kind: PartKind;
  readonly open: boolean;
  // Its run works on the answer, so it waits on nobody.
  readonly isWorkedOn: boolean;
  readonly unread: boolean;
  readonly asks: number;
  readonly unreadSince: number | null;
  readonly arrivedAt: number;
  readonly interactedAt: number;
  readonly resolvedAt: number | null;
  // The viewer may resolve it, and it comes back when the item is reopened.
  readonly isTheirs: boolean;
  readonly comesBack: boolean;
}

export interface ShownItem {
  readonly unreadCount: number;
  readonly resolved: boolean;
  // Listed under Open, though everything on it may be closed.
  readonly listedAsOpen: boolean;
  readonly section: 'open' | 'running' | 'following' | 'resolved';
  readonly latest: { readonly kind: PartKind; readonly count: number } | null;
  readonly opensOn: string | null;
  readonly firstUnread: string | null;
  readonly parts: readonly string[];
  readonly resolves: readonly string[];
  readonly reopens: readonly string[];
  readonly arrivedAt: number;
  readonly interactedAt: number;
  readonly resolvedAt: number | null;
}

const isConversation = ({ kind }: PartFacts): boolean =>
  kind === 'question' || kind === 'failure';

const newestOf = (parts: readonly PartFacts[]): PartFacts | null => {
  let newest: PartFacts | null = null;

  for (const each of parts) {
    if (newest === null || each.arrivedAt > newest.arrivedAt) {
      newest = each;
    }
  }

  return newest;
};

const countOf = (parts: readonly PartFacts[]): number => {
  let count = 0;

  for (const each of parts) {
    count += each.asks;
  }

  return count;
};

const idsOf = (parts: readonly PartFacts[]): readonly string[] =>
  parts.map(({ id }) => id);

export const shownOf = (
  parts: readonly PartFacts[],
  viewer: { readonly follows: boolean; readonly isRunning: boolean },
  // The conversation that a link names, on which the item then opens.
  named: string | null = null,
): ShownItem | null => {
  if (parts.length === 0) {
    return null;
  }

  const unread = parts.filter((each) => each.unread);
  const open = parts.filter((each) => each.open);
  const conversations = parts.filter(isConversation);
  // A question or a failed run stops the line, so the row says that first.
  const said =
    unread.length > 0 ? unread : open.filter((each) => !each.isWorkedOn);
  const spoken = newestOf(said.filter(isConversation)) ?? newestOf(said);
  const anchor =
    conversations.find(({ id }) => id === named) ??
    newestOf(conversations.filter((each) => each.open)) ??
    newestOf(conversations) ??
    newestOf(parts);
  // Only the conversation that the item opens on is shown, beside every request.
  const [first = null] = unread
    .filter((each) => !isConversation(each) || each === anchor)
    .sort(
      (one, other) =>
        (one.unreadSince ?? one.arrivedAt) -
        (other.unreadSince ?? other.arrivedAt),
    );
  const isRunning =
    viewer.isRunning || (anchor?.open === true && anchor.isWorkedOn);

  return {
    unreadCount: countOf(unread),
    resolved: open.length === 0,
    listedAsOpen: open.length > 0 || unread.length > 0,
    section:
      unread.length > 0
        ? 'open'
        : viewer.follows
          ? 'following'
          : open.length === 0
            ? 'resolved'
            : isRunning
              ? 'running'
              : 'open',
    latest: spoken && {
      kind: spoken.kind,
      count: countOf(said.filter(({ kind }) => kind === spoken.kind)),
    },
    opensOn: anchor && isConversation(anchor) ? anchor.id : null,
    firstUnread: first?.id ?? null,
    parts: idsOf(
      [...parts].sort((one, other) => one.arrivedAt - other.arrivedAt),
    ),
    resolves: idsOf(open.filter((each) => each.isTheirs)),
    // Nothing comes back while something is still open.
    reopens:
      open.length > 0 ? [] : idsOf(parts.filter((each) => each.comesBack)),
    arrivedAt: Math.max(...parts.map((each) => each.arrivedAt)),
    interactedAt: Math.max(...parts.map((each) => each.interactedAt)),
    resolvedAt:
      open.length > 0
        ? null
        : Math.max(...parts.map((each) => each.resolvedAt ?? 0)),
  };
};
