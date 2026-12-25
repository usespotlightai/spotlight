import { grantAttachmentUpload } from '@/lib/api';
import { t } from '@/lib/i18n';
import { sentWith } from '@/lib/request-failure';
import { ANSWER_WITHIN_MS, type sentBy } from '@/lib/saved-queue';
import { send } from '@/lib/send';

type UploadAttachmentInput = {
  slug: string;
  id: string;
  file: File;
  signal?: AbortSignal;
  sender?: ReturnType<typeof sentBy>;
};

// The largest file still has time to arrive before its upload address expires.
const SLOWEST_BYTES_PER_MS = 32;

const stoppedBy = (signal: AbortSignal | undefined, afterMs: number) => {
  const late = AbortSignal.timeout(afterMs);

  return signal ? AbortSignal.any([signal, late]) : late;
};

const put = async (
  url: string,
  headers: Record<string, string>,
  file: File,
  signal: AbortSignal,
): Promise<Response> => {
  try {
    return await send(url, { method: 'PUT', headers, body: file, signal });
  } catch (error) {
    throw sentWith(error, { method: 'PUT', url, status: null });
  }
};

export const uploadAttachment = async ({
  slug,
  id,
  file,
  signal,
  sender,
}: UploadAttachmentInput): Promise<void> => {
  const { data } = await grantAttachmentUpload({
    ...sender,
    path: { slug },
    body: {
      id,
      name: file.name,
      contentType: file.type || 'application/octet-stream',
      size: file.size,
    },
    throwOnError: true,
    signal: stoppedBy(signal, ANSWER_WITHIN_MS),
  });
  const { url, headers } = data;
  const { ok, status } = await put(
    url,
    headers,
    file,
    stoppedBy(
      signal,
      ANSWER_WITHIN_MS + Math.ceil(file.size / SLOWEST_BYTES_PER_MS),
    ),
  );

  if (!ok) {
    throw sentWith(
      new Error(t('common.uploadAttachment.failed', { status })),
      // A storage that fails with any 5xx can work a moment later.
      { method: 'PUT', url, status: status >= 500 ? 503 : status },
    );
  }
};
