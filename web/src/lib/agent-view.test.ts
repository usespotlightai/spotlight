import { describe, expect, it } from 'vitest';

import {
  behind,
  DETAILS_VIEW,
  NEW_THREAD,
  newThreadId,
  openedView,
  panelSearch,
  startOfThread,
  viewKey,
  viewOf,
} from '@/lib/agent-view';

describe('viewOf', () => {
  it('reads back every view that viewKey names', () => {
    for (const view of [
      DETAILS_VIEW,
      openedView('notebook', ''),
      openedView('thread', 'chat_1'),
      openedView('thread', NEW_THREAD),
      openedView('artifact', 'artifact_1'),
    ]) {
      expect(viewOf(viewKey(view))).toEqual(view);
    }
  });
});

describe('startOfThread', () => {
  it('knows the message that a new thread starts from', () => {
    expect(startOfThread(newThreadId(7))).toBe(7);
  });

  it.each(['chat_1', 'from-', 'from-x'])('leaves "%s" to the chats', (id) => {
    expect(startOfThread(id)).toBeNull();
  });
});

describe('behind', () => {
  it('leads from an artifact back to the thread it was opened from', () => {
    const thread = openedView('thread', 'chat_1');
    const artifact = openedView('artifact', 'artifact_1');

    expect(behind([DETAILS_VIEW, thread, artifact], artifact)).toBe(thread);
    expect(behind([DETAILS_VIEW], DETAILS_VIEW)).toBeNull();
  });
});

describe('panelSearch', () => {
  it('names what is open', () => {
    expect(panelSearch({ thread: 'chat_1', artifact: 'artifact_1' })).toBe(
      '?thread=chat_1&artifact=artifact_1',
    );
  });
});
