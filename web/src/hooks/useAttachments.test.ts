import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAttachments } from '@/hooks/useAttachments';
import { MAX_ATTACHMENT_BYTES } from '@/lib/attachment';
import { readinessOf } from '@/lib/attachments-machine';

const uploaded = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('@/lib/upload-attachment', () => ({
  uploadAttachment: (input: unknown) => uploaded(input),
}));

const text = () => new File(['notes'], 'notes.txt', { type: 'text/plain' });
const image = () => new File(['png'], 'shot.png', { type: 'image/png' });

beforeEach(() => {
  uploaded.mockReset();
});

describe('useAttachments', () => {
  it('uploads a file the moment it is added, and keeps its id once done', async () => {
    uploaded.mockResolvedValue({ id: 'att_1' });
    const { result } = renderHook(() => useAttachments('acme'));

    act(() => {
      result.current.add([text()]);
    });

    const anyFile: unknown = expect.any(File);
    const anySignal: unknown = expect.any(AbortSignal);
    expect(uploaded).toHaveBeenCalledWith({
      slug: 'acme',
      file: anyFile,
      signal: anySignal,
    });
    expect(readinessOf(result.current.attachments)).toBe('uploading');
    expect(result.current.ids).toEqual([]);

    await waitFor(() => expect(result.current.ids).toEqual(['att_1']));
    expect(readinessOf(result.current.attachments)).toBe('ready');
  });

  it('keeps a failed upload in view, with nothing to send for it', async () => {
    uploaded.mockRejectedValue(new Error('failed'));
    const { result } = renderHook(() => useAttachments('acme'));

    act(() => {
      result.current.add([text()]);
    });

    await waitFor(() =>
      expect(result.current.attachments[0]).toMatchObject({
        state: 'failed',
        problem: 'Upload failed',
      }),
    );
    expect(result.current.ids).toEqual([]);
  });

  it('never uploads a file larger than the limit', () => {
    const { result } = renderHook(() => useAttachments('acme'));
    const large = text();
    Object.defineProperty(large, 'size', { value: MAX_ATTACHMENT_BYTES + 1 });

    act(() => {
      result.current.add([large]);
    });

    expect(uploaded).not.toHaveBeenCalled();
    expect(result.current.attachments[0]).toMatchObject({
      state: 'failed',
      problem: 'The file is too large. Maximum size: 25 MB',
    });
  });

  it('keeps an image to preview, and nothing to preview for other files', () => {
    uploaded.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useAttachments('acme'));
    const picture = image();

    act(() => {
      result.current.add([picture, text()]);
    });

    const shot = result.current.attachments.at(0);
    const notes = result.current.attachments.at(1);
    expect(shot?.imageSource).toEqual({ blob: picture });
    expect(notes?.imageSource).toBeNull();

    act(() => result.current.remove(shot?.key ?? ''));

    expect(result.current.attachments).toHaveLength(1);
  });

  it('clears a file removed while it was still going up', async () => {
    let land: (granted: { id: string }) => void = () => {};
    uploaded.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    const { result } = renderHook(() => useAttachments('acme'));

    act(() => {
      result.current.add([text()]);
    });
    act(() => result.current.clear());
    await act(async () => {
      land({ id: 'att_1' });
    });

    expect(result.current.attachments).toEqual([]);
    expect(result.current.ids).toEqual([]);
  });

  it('stops the upload of a removed file, and never reports it ready', async () => {
    let land: (granted: { id: string }) => void = () => {};
    uploaded.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    const onReady = vi.fn();
    const { result } = renderHook(() => useAttachments('acme', onReady));

    act(() => {
      result.current.add([text()]);
    });
    act(() => result.current.remove(result.current.attachments[0]?.key ?? ''));
    await act(async () => {
      land({ id: 'att_1' });
    });

    expect(uploaded.mock.calls[0]?.[0]).toMatchObject({
      signal: { aborted: true },
    });
    expect(onReady).not.toHaveBeenCalled();
    expect(result.current.attachments).toEqual([]);
  });
});
