import { captureException } from '@sentry/react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createEditor, type LexicalEditor } from 'lexical';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Unsent, useChatMessage } from '@/hooks/useChatMessage';
import type { SharedDraft } from '@/hooks/useSharedDraft';
import { sentWith } from '@/lib/request-failure';
import type { SharedAttachment } from '@/lib/shared-draft';
import { partial } from '@/test/partial';

const uploaded = vi.fn<(input: { readonly id: string }) => unknown>();

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

vi.mock('@/lib/upload-attachment', () => ({
  uploadAttachment: (input: { readonly id: string }) => uploaded(input),
}));

vi.mock('@/lib/device-files', () => ({
  forgetOnDevice: async () => {},
  keepOnDevice: async () => true,
  deviceFileState: () => 'waiting',
  startUpload: () => {},
  holdOnPage: () => () => {},
  watchDeviceFiles: () => () => {},
}));

const image = () => new File(['png'], 'shot.png', { type: 'image/png' });

const draft = (
  attachments: readonly SharedAttachment[],
  generation: number,
  share: (attachment: SharedAttachment) => void,
): SharedDraft =>
  partial<SharedDraft>({
    attachments,
    generation,
    share,
    unshare: vi.fn(),
  });

const synced = (name: string, generation: number, isSynced: boolean) =>
  partial<SharedDraft>({
    name,
    generation,
    synced: isSynced,
    sentText: 'Cap the retries at 500.',
    attachments: [],
    share: vi.fn(),
    unshare: vi.fn(),
  });

const editorWith = (update: () => void): LexicalEditor => {
  const editor = createEditor();
  vi.spyOn(editor, 'update').mockImplementation(update);
  return editor;
};

const watched = (shared: SharedDraft) => {
  const update = vi.fn();
  const hook = renderHook(
    ({ shared }) => useChatMessage('acme', [], '', shared),
    { initialProps: { shared } },
  );
  hook.result.current.editor.current = editorWith(update);

  return { ...hook, update };
};

const released = (message: {
  readonly current: ReturnType<typeof useChatMessage>;
}): Unsent => {
  const sent: Unsent[] = [];
  act(() => {
    sent.push(message.current.release());
  });
  const unsent = sent.at(0);

  if (!unsent) {
    throw new Error('Nothing was released');
  }

  return unsent;
};

const uploadedId = (at: number): string | undefined =>
  uploaded.mock.calls.at(at)?.[0].id;

beforeEach(() => {
  uploaded.mockReset();
});

describe('useChatMessage in a shared draft', () => {
  it('hands an upload to the draft once, and does not hand it over again after the draft is sent', async () => {
    uploaded.mockResolvedValue(undefined);
    const shared: SharedAttachment[] = [];
    const share = vi.fn((each: SharedAttachment) => shared.push(each));
    const { result, rerender } = renderHook(
      ({ attachments, generation }) =>
        useChatMessage('acme', [], '', draft(attachments, generation, share)),
      { initialProps: { attachments: [...shared], generation: 0 } },
    );

    act(() => result.current.attach([image()]));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));

    rerender({ attachments: [...shared], generation: 0 });
    expect(result.current.outgoing.attachments).toEqual([uploadedId(0)]);

    rerender({ attachments: [], generation: 1 });
    rerender({ attachments: [], generation: 1 });

    expect(share).toHaveBeenCalledTimes(1);
    expect(result.current.outgoing.attachments).toEqual([]);
    expect(result.current.images).toEqual([]);
  });

  it('lets a file go with its message while it waits on this device, and takes it back with it', async () => {
    uploaded.mockRejectedValue(
      sentWith(new Error('Failed to fetch'), {
        method: 'PUT',
        url: 'https://files.example/pending/1',
        status: null,
      }),
    );
    const share = vi.fn();
    const { result } = renderHook(() =>
      useChatMessage('acme', [], '', draft([], 0, share)),
    );

    act(() => result.current.attach([image()]));
    await waitFor(() =>
      expect(result.current.attachmentsReadiness).toBe('ready'),
    );
    expect(result.current.outgoing.attachments).toEqual([uploadedId(0)]);

    const unsent = released(result);
    expect(result.current.images).toEqual([]);

    act(() => result.current.restore(unsent));
    expect(result.current.outgoing.attachments).toEqual([uploadedId(0)]);
    expect(share).not.toHaveBeenCalled();
  });

  it('takes the shared files along with a message that waits for a file, and shares them again when it comes back', async () => {
    uploaded.mockRejectedValue(
      sentWith(new Error('Failed to fetch'), {
        method: 'PUT',
        url: 'https://files.example/pending/1',
        status: null,
      }),
    );
    const theirs = {
      key: 'k1',
      id: 'att_2',
      name: 'a.png',
      size: 3,
      image: true,
    };
    const share = vi.fn();
    const shared = draft([theirs], 0, share);
    const { result } = renderHook(() => useChatMessage('acme', [], '', shared));

    act(() => result.current.attach([image()]));
    await waitFor(() =>
      expect(result.current.attachmentsReadiness).toBe('ready'),
    );
    const unsent = released(result);
    expect(shared.unshare).toHaveBeenCalledExactlyOnceWith('k1');

    act(() => result.current.restore(unsent));
    expect(share).toHaveBeenCalledExactlyOnceWith(theirs);
  });

  it('never hands a file to the draft once it was removed while going up', async () => {
    let land: () => void = () => {};
    uploaded.mockReturnValue(
      new Promise<void>((resolve) => {
        land = resolve;
      }),
    );
    const share = vi.fn();
    const { result } = renderHook(() =>
      useChatMessage('acme', [], '', draft([], 0, share)),
    );

    act(() => result.current.attach([image()]));
    const key = result.current.images[0]?.key ?? '';
    act(() => result.current.remove(key));
    await act(async () => {
      land();
    });

    expect(share).not.toHaveBeenCalled();
    expect(result.current.images).toEqual([]);
  });

  it('sends the image a teammate handed to the draft', () => {
    const { result } = renderHook(() =>
      useChatMessage(
        'acme',
        [],
        '',
        draft(
          [{ key: 'k1', id: 'att_2', name: 'a.png', size: 3, image: true }],
          0,
          vi.fn(),
        ),
      ),
    );

    expect(result.current.outgoing.attachments).toEqual(['att_2']);
    expect(result.current.images.map((each) => each.name)).toEqual(['a.png']);
    expect(result.current.images[0]?.imageSource).toEqual({
      url: '/api/workspaces/acme/attachments/att_2',
      id: 'att_2',
    });
  });
});

describe('useChatMessage attachments readiness', () => {
  it('is uploading while an image goes up, then ready', async () => {
    let land: () => void = () => {};
    uploaded.mockReturnValue(
      new Promise<void>((resolve) => {
        land = resolve;
      }),
    );
    const { result } = renderHook(() => useChatMessage('acme', [], ''));

    act(() => result.current.attach([image()]));
    expect(result.current.attachmentsReadiness).toBe('uploading');

    await act(async () => {
      land();
    });
    expect(result.current.attachmentsReadiness).toBe('ready');
  });

  it('is failed while a failed image is in the message, so nothing is dropped silently', async () => {
    uploaded.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useChatMessage('acme', [], ''));

    act(() => result.current.attach([image()]));
    await waitFor(() =>
      expect(result.current.attachmentsReadiness).toBe('failed'),
    );

    act(() => result.current.remove(result.current.images[0]?.key ?? ''));
    expect(result.current.attachmentsReadiness).toBe('ready');
  });
});

describe('useChatMessage clearing a sent draft', () => {
  it('clears the draft when it is sent', () => {
    const { rerender, update } = watched(synced('task-draft:a', 3, true));

    rerender({ shared: synced('task-draft:a', 4, true) });

    expect(update).toHaveBeenCalledTimes(1);
  });

  it('leaves the next draft alone after a switch from a sent draft', () => {
    const { rerender, update } = watched(synced('task-draft:a', 3, true));

    rerender({ shared: synced('task-draft:b', 0, false) });
    rerender({ shared: synced('task-draft:b', 2, true) });

    expect(update).not.toHaveBeenCalled();
  });
});

describe('useChatMessage putting back a refused message', () => {
  it('writes the sent text back in front of what was typed since', () => {
    const update = vi.fn();
    const { result } = renderHook(() =>
      useChatMessage('acme', [], 'try again'),
    );
    result.current.editor.current = editorWith(update);

    const unsent = released(result);
    act(() => result.current.restore(unsent));

    expect(update).toHaveBeenCalledTimes(2);
  });

  it('reports a refused message that has no box to go back to', () => {
    const { result } = renderHook(() =>
      useChatMessage('acme', [], 'try again'),
    );

    const unsent = released(result);
    act(() => result.current.restore(unsent));

    expect(captureException).toHaveBeenCalledOnce();
  });

  it('puts back the message of each refused send, not the latest one', async () => {
    uploaded.mockResolvedValue(undefined);
    const { result } = renderHook(() => useChatMessage('acme', [], ''));

    act(() => result.current.attach([image()]));
    await waitFor(() =>
      expect(result.current.outgoing.attachments).toEqual([uploadedId(0)]),
    );
    const first = released(result);

    act(() => result.current.attach([image()]));
    await waitFor(() =>
      expect(result.current.outgoing.attachments).toEqual([uploadedId(1)]),
    );
    released(result);

    act(() => result.current.restore(first));
    expect(result.current.outgoing.attachments).toEqual([uploadedId(0)]);
  });

  it('puts an uploaded file back after the box cleared it', async () => {
    uploaded.mockResolvedValue(undefined);
    const { result } = renderHook(() => useChatMessage('acme', [], ''));

    act(() => {
      result.current.attach([image()]);
    });
    await waitFor(() =>
      expect(result.current.outgoing.attachments).toEqual([uploadedId(0)]),
    );

    const unsent = released(result);
    expect(result.current.outgoing.attachments).toEqual([]);

    act(() => result.current.restore(unsent));
    expect(result.current.outgoing.attachments).toEqual([uploadedId(0)]);
    expect(result.current.outgoing.files).toEqual([
      {
        id: uploadedId(0),
        name: 'shot.png',
        size: 3,
        contentType: 'image/png',
      },
    ]);
  });
});
