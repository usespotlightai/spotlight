import { WebSocketStatus } from '@hocuspocus/provider';

export type DraftLink =
  | { readonly state: 'offline' }
  | { readonly state: 'syncing' }
  | { readonly state: 'synced' };

export type DraftLinkEvent =
  | { readonly type: 'status'; readonly status: WebSocketStatus }
  | { readonly type: 'synced' }
  | { readonly type: 'closed' };

export const DRAFT_SYNCING: DraftLink = { state: 'syncing' };

const OFFLINE: DraftLink = { state: 'offline' };

const SYNCED: DraftLink = { state: 'synced' };

export const draftLink = (
  link: DraftLink,
  event: DraftLinkEvent,
): DraftLink => {
  if (event.type === 'closed') {
    return link.state === 'syncing' ? link : DRAFT_SYNCING;
  }

  if (event.type === 'synced') {
    return link.state === 'syncing' ? SYNCED : link;
  }

  if (event.status === WebSocketStatus.Disconnected) {
    return OFFLINE;
  }

  return link.state === 'offline' ? DRAFT_SYNCING : link;
};

export const onlineIn = (link: DraftLink): boolean => link.state !== 'offline';

export const syncedIn = (link: DraftLink): boolean => link.state === 'synced';
