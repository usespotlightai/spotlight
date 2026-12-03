import { WebSocketStatus } from '@hocuspocus/provider';
import { describe, expect, it } from 'vitest';

import {
  DRAFT_SYNCING,
  draftLink,
  type DraftLink,
  type DraftLinkEvent,
  onlineIn,
  syncedIn,
} from '@/lib/draft-link-machine';

const offline: DraftLink = { state: 'offline' };
const synced: DraftLink = { state: 'synced' };

const status = (value: WebSocketStatus): DraftLinkEvent => ({
  type: 'status',
  status: value,
});

describe('draftLink', () => {
  it('counts as online but not synced while it connects', () => {
    expect(onlineIn(DRAFT_SYNCING)).toBe(true);
    expect(syncedIn(DRAFT_SYNCING)).toBe(false);
  });

  it('syncs while online', () => {
    expect(draftLink(DRAFT_SYNCING, { type: 'synced' })).toEqual(synced);
    expect(syncedIn(synced)).toBe(true);
  });

  it('goes offline and unsynced when the socket drops', () => {
    for (const link of [DRAFT_SYNCING, synced]) {
      const dropped = draftLink(link, status(WebSocketStatus.Disconnected));

      expect(dropped).toEqual(offline);
      expect(onlineIn(dropped)).toBe(false);
      expect(syncedIn(dropped)).toBe(false);
    }
  });

  it('syncs again once the socket comes back', () => {
    expect(draftLink(offline, status(WebSocketStatus.Connecting))).toBe(
      DRAFT_SYNCING,
    );
    expect(draftLink(offline, status(WebSocketStatus.Connected))).toBe(
      DRAFT_SYNCING,
    );
  });

  it('refuses a sync while offline and a sync it already has', () => {
    expect(draftLink(offline, { type: 'synced' })).toBe(offline);
    expect(draftLink(synced, { type: 'synced' })).toBe(synced);
  });

  it('starts the next draft syncing once the provider closes', () => {
    expect(draftLink(synced, { type: 'closed' })).toBe(DRAFT_SYNCING);
    expect(draftLink(offline, { type: 'closed' })).toBe(DRAFT_SYNCING);
    expect(draftLink(DRAFT_SYNCING, { type: 'closed' })).toBe(DRAFT_SYNCING);
  });

  it('keeps the link on a socket status that changes nothing', () => {
    expect(draftLink(synced, status(WebSocketStatus.Connected))).toBe(synced);
    expect(draftLink(DRAFT_SYNCING, status(WebSocketStatus.Connecting))).toBe(
      DRAFT_SYNCING,
    );
  });
});
