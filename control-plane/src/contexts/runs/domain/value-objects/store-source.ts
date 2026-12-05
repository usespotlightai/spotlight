export const STORE_SOURCES = ['line', 'workspace'] as const;

export type StoreSource = (typeof STORE_SOURCES)[number];
