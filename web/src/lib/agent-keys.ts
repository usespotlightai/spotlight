export const agentKeys = {
  all: ['agents'] as const,
  inWorkspace: (slug?: string) => ['agents', slug ?? null] as const,
  presences: ['agents', 'presence'] as const,
  presence: (slug?: string) => ['agents', 'presence', slug ?? null] as const,
  mainChat: (agentId?: string) =>
    ['agents', 'main-chat', agentId ?? null] as const,
  settings: (agentId?: string) =>
    ['agents', 'settings', agentId ?? null] as const,
  spending: (agentId?: string) =>
    ['agents', 'spending', agentId ?? null] as const,
  routines: (agentId?: string) =>
    ['agents', 'routines', agentId ?? null] as const,
  notebook: (agentId?: string) =>
    ['agents', 'notebook', agentId ?? null] as const,
  notebookRevisions: (agentId?: string) =>
    ['agents', 'notebook', agentId ?? null, 'revisions'] as const,
  notebookRevision: (agentId: string, revision: number) =>
    ['agents', 'notebook', agentId, 'revisions', revision] as const,
};
