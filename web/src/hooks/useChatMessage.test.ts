import { captureException } from '@sentry/react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createEditor, type LexicalEditor } from 'lexical';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Unsent, useChatMessage } from '@/hooks/useChatMessage';
import type { SharedDraft } from '@/hooks/useSharedDraft';
import type { SharedAttachment } from '@/lib/shared-draft';
import { partial } from '@/test/partial';

const uploaded = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

vi.mock('@/lib/upload-attachment', () => ({
  uploadAttachment: (input: unknown) => uploaded(input),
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

beforeEach(() => {
  uploaded.mockReset();
});

describe('useChatMessage in a shared draft', () => {
  it('hands an upload to the draft once, and does not hand it over again after the draft is sent', async () => {
    uploaded.mockResolvedValue({ id: 'att_1' });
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
    expect(result.current.outgoing.attachments).toEqual(['att_1']);

    rerender({ attachments: [], generation: 1 });
    rerender({ attachments: [], generation: 1 });

    expect(share).toHaveBeenCalledTimes(1);
    expect(result.current.outgoing.attachments).toEqual([]);
    expect(result.current.images).toEqual([]);
  });

  it('never hands a file to the draft once it was removed while going up', async () => {
    let land: (granted: { id: string }) => void = () => {};
    uploaded.mockReturnValue(
      new Promise((resolve) => {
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
      land({ id: 'att_1' });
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
    });
  });
});

describe('useChatMessage attachments readiness', () => {
  it('is uploading while an image goes up, then ready', async () => {
    let land: (granted: { id: string }) => void = () => {};
    uploaded.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    const { result } = renderHook(() => useChatMessage('acme', [], ''));

    act(() => result.current.attach([image()]));
    expect(result.current.attachmentsReadiness).toBe('uploading');

    await act(async () => {
      land({ id: 'att_1' });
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
    uploaded.mockResolvedValueOnce({ id: 'att_1' });
    uploaded.mockResolvedValueOnce({ id: 'att_2' });
    const { result } = renderHook(() => useChatMessage('acme', [], ''));

    act(() => result.current.attach([image()]));
    await waitFor(() =>
      expect(result.current.outgoing.attachments).toEqual(['att_1']),
    );
    const first = released(result);

    act(() => result.current.attach([image()]));
    await waitFor(() =>
      expect(result.current.outgoing.attachments).toEqual(['att_2']),
    );
    released(result);

    act(() => result.current.restore(first));
    expect(result.current.outgoing.attachments).toEqual(['att_1']);
  });

  it('puts an uploaded file back after the box cleared it', async () => {
    uploaded.mockResolvedValue({ id: 'att_1' });
    const { result } = renderHook(() => useChatMessage('acme', [], ''));

    act(() => {
      result.current.attach([image()]);
    });
    await waitFor(() =>
      expect(result.current.outgoing.attachments).toEqual(['att_1']),
    );

    const unsent = released(result);
    expect(result.current.outgoing.attachments).toEqual([]);

    act(() => result.current.restore(unsent));
    expect(result.current.outgoing.attachments).toEqual(['att_1']);
    expect(result.current.outgoing.files).toEqual([
      { id: 'att_1', name: 'shot.png', size: 3, contentType: 'image/png' },
    ]);
  });
});
