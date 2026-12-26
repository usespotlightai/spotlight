// What the panel of an agent's page can show.
export type AgentView =
  | { readonly kind: 'details' }
  | { readonly kind: 'thread' | 'artifact'; readonly id: string };

export const DETAILS_VIEW: AgentView = { kind: 'details' };

export const AGENT_PANE_SLOT = 'agent-pane';

export const viewKey = (view: AgentView): string =>
  view.kind === 'details' ? view.kind : `${view.kind}:${view.id}`;

export const viewOf = (key: string): AgentView => {
  const at = key.indexOf(':');
  const id = key.slice(at + 1);

  if (at === -1) {
    return DETAILS_VIEW;
  }

  return { kind: key.startsWith('artifact:') ? 'artifact' : 'thread', id };
};

const ORDER = ['details', 'thread', 'artifact'];

// What leaving a view leads to: an artifact can be opened from a thread, not the
// other way around.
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
  thread?: string;
  artifact?: string;
};

export const panelSearch = ({
  about = false,
  thread,
  artifact,
}: PanelAddress): string => {
  const search = new URLSearchParams({
    ...(about && { about: '' }),
    ...(thread !== undefined && { thread }),
    ...(artifact !== undefined && { artifact }),
  });

  return `?${search.toString()}`;
};
