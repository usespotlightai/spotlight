import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ownQueryCache } from '@/lib/query-cache';
import { tellUnsent } from '@/lib/unsent-message';

const added = vi.hoisted(() => vi.fn<(shown: unknown) => string>());

vi.mock('@/lib/toast', () => ({ toast: { add: added, close: vi.fn() } }));

const refused = new Error('refused');

beforeEach(() => {
  added.mockReset().mockReturnValue('toast_1');
  localStorage.clear();
  ownQueryCache('ada');
});

describe('a message that was not sent', () => {
  it('offers its words, and names the files to attach again', () => {
    tellUnsent(
      'ada',
      { body: 'See this', files: [{ id: 'file_1', name: 'a.png' }] },
      refused,
    );

    expect(added.mock.calls[0]).toMatchObject([
      {
        description: expect.stringContaining('Attach again: a.png.') as unknown,
        actionProps: { children: 'Copy message' },
      },
    ]);
  });

  it('offers nothing to copy when it had only files', () => {
    tellUnsent(
      'ada',
      { body: ' ', files: [{ id: 'file_1', name: 'a.png' }] },
      refused,
    );

    expect(added).toHaveBeenCalledOnce();
    expect(added.mock.calls[0]?.[0]).not.toHaveProperty('actionProps');
  });

  it('is not shown to the next person who logs in', () => {
    ownQueryCache('bea');
    tellUnsent('ada', { body: 'Secret', files: [] }, refused);

    expect(added).not.toHaveBeenCalled();
  });
});
