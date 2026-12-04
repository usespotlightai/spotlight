export const WORK_SIGNALS = Symbol('WORK_SIGNALS');

export type WorkTopic = `work:${string}` | `room:${string}` | `calls:${string}`;

export const workIn = (workspaceId: string): WorkTopic => `work:${workspaceId}`;

export const roomIn = (workspaceId: string): WorkTopic => `room:${workspaceId}`;

export const callsIn = (workspaceId: string): WorkTopic =>
  `calls:${workspaceId}`;

export const isWorkTopic = (topic: string): topic is WorkTopic =>
  /^(work|room|calls):.+$/.test(topic);

export interface WorkSignalsPort {
  signal(topics: readonly WorkTopic[]): void;

  watch(topics: readonly WorkTopic[], signalled: () => void): () => void;
}
