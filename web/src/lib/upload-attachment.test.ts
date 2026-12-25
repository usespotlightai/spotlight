import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sentRequestOf } from '@/lib/request-failure';
import { isStorageRefusal, unreachable } from '@/lib/saved-queue';
import { uploadAttachment } from '@/lib/upload-attachment';

const grant = vi.hoisted(() => vi.fn<(options: unknown) => Promise<unknown>>());
const send = vi.hoisted(() => vi.fn<typeof fetch>());

vi.mock('@/lib/api', () => ({ grantAttachmentUpload: grant }));
vi.mock('@/lib/send', () => ({ send }));

const file = new File(['notes'], 'notes.txt', { type: 'text/plain' });
const upload = async () =>
  uploadAttachment({ slug: 'acme', id: 'file_1', file });
const failure = async (): Promise<unknown> => {
  try {
    await upload();
    return null;
  } catch (error) {
    return error;
  }
};

beforeEach(() => {
  grant.mockReset().mockResolvedValue({
    data: {
      id: 'file_1',
      url: 'https://files.example/pending/file_1?signature=secret',
      headers: { 'content-type': 'text/plain' },
    },
  });
  send.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
});

describe('uploadAttachment', () => {
  it('asks for an address under the id of the file, and sends the bytes there', async () => {
    await upload();

    expect(grant).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { slug: 'acme' },
        body: {
          id: 'file_1',
          name: 'notes.txt',
          contentType: 'text/plain',
          size: 5,
        },
      }),
    );
    expect(send).toHaveBeenCalledWith(
      'https://files.example/pending/file_1?signature=secret',
      expect.objectContaining({ method: 'PUT', body: file }),
    );
  });

  it('can be tried later when the storage cannot be reached, and never tells its signed address', async () => {
    send.mockRejectedValue(new TypeError('Failed to fetch'));
    const error = await failure();

    expect(unreachable(error)).toBe(true);
    expect(sentRequestOf(error)?.path).toBe('/pending/file_1');
  });

  it.each([
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [403, false],
    [413, false],
  ])(
    'with a %i from the storage, can be tried later: %s',
    async (status, later) => {
      send.mockResolvedValue(new Response(null, { status }));

      const error = await failure();

      expect(unreachable(error)).toBe(later);
      expect(isStorageRefusal(error)).toBe(!later);
    },
  );
});
