export const REOPEN_MS = 1_000;
export const REOPEN_LIMIT_MS = 30_000;

export type LiveConnection =
  | {
      readonly state: 'connecting';
      readonly connection: number;
      readonly backoffMs: number;
    }
  | { readonly state: 'promoted'; readonly connection: number }
  | { readonly state: 'open'; readonly connection: number }
  | {
      readonly state: 'replacing';
      readonly connection: number;
      readonly next: number;
    }
  | { readonly state: 'waiting'; readonly delayMs: number };

export type LiveConnectionEvent =
  | { readonly type: 'ready'; readonly connection: number }
  | { readonly type: 'lost'; readonly connection: number }
  | { readonly type: 'unanswered'; readonly connection: number }
  | { readonly type: 'replace'; readonly connection: number }
  | { readonly type: 'reopen'; readonly connection: number };

export const firstConnection = (connection: number): LiveConnection => ({
  state: 'connecting',
  connection,
  backoffMs: REOPEN_MS,
});

export const connectionsOf = (live: LiveConnection): readonly number[] => {
  switch (live.state) {
    case 'connecting':
    case 'promoted':
    case 'open':
      return [live.connection];
    case 'replacing':
      return [live.connection, live.next];
    case 'waiting':
      return [];
  }
};

export const answerWaitOf = (
  live: LiveConnection,
  shortestMs: number,
): number =>
  live.state === 'connecting'
    ? Math.max(shortestMs, live.backoffMs)
    : shortestMs;

export const isLive = (live: LiveConnection): boolean =>
  live.state === 'open' || live.state === 'replacing';

const dropped = (event: LiveConnectionEvent): boolean =>
  event.type === 'lost' || event.type === 'unanswered';

export const liveConnectionMachine = (
  live: LiveConnection,
  event: LiveConnectionEvent,
): LiveConnection => {
  switch (live.state) {
    case 'connecting':
      if (event.type === 'replace') {
        return { ...live, connection: event.connection };
      }
      if (event.connection !== live.connection) {
        return live;
      }
      if (event.type === 'ready') {
        return { state: 'open', connection: live.connection };
      }
      return dropped(event)
        ? { state: 'waiting', delayMs: live.backoffMs }
        : live;
    case 'promoted':
      if (event.type === 'replace') {
        return { state: 'promoted', connection: event.connection };
      }
      if (event.connection !== live.connection) {
        return live;
      }
      if (event.type === 'ready') {
        return { state: 'open', connection: live.connection };
      }
      return dropped(event) ? { state: 'waiting', delayMs: REOPEN_MS } : live;
    case 'open':
      if (event.type === 'replace') {
        return {
          state: 'replacing',
          connection: live.connection,
          next: event.connection,
        };
      }
      if (event.type === 'lost' && event.connection === live.connection) {
        return { state: 'waiting', delayMs: REOPEN_MS };
      }
      return live;
    case 'replacing':
      if (event.type === 'replace') {
        return { ...live, next: event.connection };
      }
      if (event.type === 'ready' && event.connection === live.next) {
        return { state: 'open', connection: live.next };
      }
      if (dropped(event) && event.connection === live.next) {
        return { state: 'open', connection: live.connection };
      }
      if (event.type === 'lost' && event.connection === live.connection) {
        return { state: 'promoted', connection: live.next };
      }
      return live;
    case 'waiting':
      return event.type === 'reopen'
        ? {
            state: 'connecting',
            connection: event.connection,
            backoffMs: Math.min(live.delayMs * 2, REOPEN_LIMIT_MS),
          }
        : live;
  }
};
