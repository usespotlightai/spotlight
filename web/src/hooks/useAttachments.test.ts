import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAttachments } from '@/hooks/useAttachments';
import { MAX_ATTACHMENT_BYTES } from '@/lib/attachment';
import { readinessOf } from '@/lib/attachments-machine';
import { sentWith } from '@/lib/request-failure';

const uploaded = vi.fn<(...args: unknown[]) => unknown>();

const device = vi.hoisted(() => ({
  keepOnDevice: vi.fn<(id: string, input: unknown) => Promise<boolean>>(),
  startUpload: vi.fn<(id: string) => void>(),
  state: 'waiting',
  watchers: new Set<() => void>(),
  forgetOnDevice: vi.fn<(ids: readonly string[]) => Promise<void>>(),
}));

vi.mock('@/lib/device-files', () => ({
  ...device,
  holdOnPage: () => () => {},
  deviceFileState: () => device.state,
  watchDeviceFiles: (watcher: () => void) => {
    device.watchers.add(watcher);
    return () => device.watchers.delete(watcher);
  },
}));

const deviceNow = (state: string) => {
  device.state = state;

  for (const watcher of device.watchers) {
    watcher();
  }
};
vi.mock('@/lib/upload-attachment', () => ({
  uploadAttachment: (input: unknown) => uploaded(input),
}));

const text = () => new File(['notes'], 'notes.txt', { type: 'text/plain' });
const image = () => new File(['png'], 'shot.png', { type: 'image/png' });

beforeEach(() => {
  uploaded.mockReset();
  device.keepOnDevice.mockReset().mockResolvedValue(true);
  device.startUpload.mockReset();
  device.state = 'waiting';
  device.forgetOnDevice.mockReset().mockResolvedValue(undefined);
});

describe('useAttachments', () => {
  it('uploads a file the moment it is added, and keeps its id once done', async () => {
    uploaded.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAttachments('acme'));

    act(() => {
      result.current.add([text()]);
    });

    const anyId: unknown = expect.any(String);
    const anyFile: unknown = expect.any(File);
    const anySignal: unknown = expect.any(AbortSignal);
    expect(uploaded).toHaveBeenCalledWith({
      slug: 'acme',
      id: anyId,
      file: anyFile,
      signal: anySignal,
    });
    expect(readinessOf(result.current.attachments)).toBe('uploading');
    expect(result.current.files).toEqual([]);

    await waitFor(() => expect(result.current.files).toHaveLength(1));
    expect(uploaded.mock.calls[0]?.[0]).toMatchObject({
      id: result.current.files[0]?.id,
    });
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
    expect(result.current.files).toEqual([]);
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
    let land: () => void = () => {};
    uploaded.mockReturnValue(
      new Promise<void>((resolve) => {
        land = resolve;
      }),
    );
    const { result } = renderHook(() => useAttachments('acme'));

    act(() => {
      result.current.add([text()]);
    });
    act(() => result.current.clear());
    await act(async () => {
      land();
    });

    expect(result.current.attachments).toEqual([]);
    expect(result.current.files).toEqual([]);
  });

  it('stops the upload of a removed file, and never reports it ready', async () => {
    let land: () => void = () => {};
    uploaded.mockReturnValue(
      new Promise<void>((resolve) => {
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
      land();
    });

    expect(uploaded.mock.calls[0]?.[0]).toMatchObject({
      signal: { aborted: true },
    });
    expect(onReady).not.toHaveBeenCalled();
    expect(result.current.attachments).toEqual([]);
  });
});

const noConnection = () =>
  sentWith(new Error('Failed to fetch'), {
    method: 'PUT',
    url: 'https://files.example/pending/1?signature=secret',
    status: null,
  });

describe('a file that is added without a connection', () => {
  const addOffline = async (onReady?: () => void) => {
    uploaded.mockRejectedValue(noConnection());
    const { result } = renderHook(() => useAttachments('acme', onReady));

    act(() => {
      result.current.add([text()]);
    });
    await waitFor(() =>
      expect(result.current.attachments[0]).toMatchObject({
        onDevice: 'waiting',
      }),
    );

    return result;
  };

  it('is kept on the device and can be sent, under the id it keeps', async () => {
    const onReady = vi.fn();
    const result = await addOffline(onReady);

    expect(readinessOf(result.current.attachments)).toBe('ready');
    expect(device.keepOnDevice.mock.calls[0]?.[0]).toBe(
      result.current.files[0]?.id,
    );
    expect(onReady).not.toHaveBeenCalled();
  });

  it('is ready for others once it is uploaded', async () => {
    const onReady = vi.fn();
    const result = await addOffline(onReady);
    const id = result.current.files[0]?.id;
    expect(device.startUpload).toHaveBeenCalledWith(id);

    act(() => {
      deviceNow('uploaded');
      deviceNow('uploaded');
    });

    expect(onReady).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id }),
    );
    expect(result.current.attachments[0]).toMatchObject({
      onDevice: 'uploaded',
    });
  });

  it('is not given to others when its message went during the upload', async () => {
    const onReady = vi.fn();
    const result = await addOffline(onReady);

    act(() => result.current.releaseKept());
    act(() => deviceNow('uploaded'));

    expect(onReady).not.toHaveBeenCalled();
  });

  it.each([
    ['refused', 'Upload failed'],
    ['missing', 'No longer on this device'],
  ])('fails when it is %s', async (state, problem) => {
    const result = await addOffline();

    act(() => deviceNow(state));

    expect(result.current.attachments[0]).toMatchObject({
      state: 'failed',
      problem,
    });
  });

  it('leaves the device when the person removes it', async () => {
    const result = await addOffline();
    const [{ id }] = result.current.files;

    act(() => result.current.remove(result.current.attachments[0]?.key ?? ''));

    expect(device.forgetOnDevice).toHaveBeenCalledWith([id]);
  });

  it('fails when the device cannot keep it', async () => {
    device.keepOnDevice.mockResolvedValue(false);
    uploaded.mockRejectedValue(noConnection());
    const { result } = renderHook(() => useAttachments('acme'));

    act(() => {
      result.current.add([text()]);
    });

    await waitFor(() =>
      expect(result.current.attachments[0]).toMatchObject({ state: 'failed' }),
    );
  });
});
