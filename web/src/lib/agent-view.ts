// What the panel of an agent's page can show.
export type AgentView =
  | { readonly kind: 'details' }
  | { readonly kind: 'notebook' }
  | { readonly kind: 'thread' | 'artifact' | 'goal'; readonly id: string };

export type OpenedKind = Exclude<AgentView['kind'], 'details'>;

export const DETAILS_VIEW: AgentView = { kind: 'details' };

export const AGENT_PANE_SLOT = 'agent-pane';

const NOTEBOOK_VIEW: AgentView = { kind: 'notebook' };

export const openedView = (kind: OpenedKind, id: string): AgentView =>
  kind === 'notebook' ? NOTEBOOK_VIEW : { kind, id };

export const viewKey = (view: AgentView): string =>
  'id' in view ? `${view.kind}:${view.id}` : view.kind;

export const viewOf = (key: string): AgentView => {
  const at = key.indexOf(':');
  const id = key.slice(at + 1);

  if (at === -1) {
    return key === 'notebook' ? NOTEBOOK_VIEW : DETAILS_VIEW;
  }

  const kind = (['artifact', 'goal'] as const).find((each) =>
    key.startsWith(`${each}:`),
  );

  return { kind: kind ?? 'thread', id };
};

const ORDER = ['details', 'notebook', 'thread', 'artifact', 'goal'];

// What leaving a view leads to: an artifact or a goal can be opened from a thread,
// not the other way around.
export const behind = (
  views: readonly AgentView[],
  view: AgentView,
): AgentView | null =>
  views.findLast(
    (each) => ORDER.indexOf(each.kind) < ORDER.indexOf(view.kind),
  ) ?? null;

type PanelAddress = {
  // Whether the details lie over the conversation.
  about?: boolean;
  notebook?: boolean;
  thread?: string;
  artifact?: string;
  goal?: string;
};

export const panelSearch = ({
  about = false,
  notebook = false,
  thread,
  artifact,
  goal,
}: PanelAddress): string => {
  const search = new URLSearchParams({
    ...(about && { about: '' }),
    ...(notebook && { notebook: '' }),
    ...(thread !== undefined && { thread }),
    ...(artifact !== undefined && { artifact }),
    ...(goal !== undefined && { goal }),
  });

  return `?${search.toString()}`;
};

const FROM = 'from-';

/** How the address names the thread of a message that nobody replied to yet. */
export const newThreadId = (position: number): string => `${FROM}${position}`;

/** The message that such a thread starts from. Null for a thread that exists. */
export const startOfThread = (id: string): number | null => {
  const position = id.startsWith(FROM) ? id.slice(FROM.length) : '';

  return /^\d+$/.test(position) ? Number(position) : null;
};
