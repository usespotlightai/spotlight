import { grantAttachmentUpload } from '@/lib/api';
import { t } from '@/lib/i18n';
import { send } from '@/lib/send';

type UploadAttachmentInput = {
  slug: string;
  file: File;
  signal: AbortSignal;
};

const grant = async (slug: string, file: File, signal: AbortSignal) => {
  const { data } = await grantAttachmentUpload({
    path: { slug },
    body: {
      name: file.name,
      contentType: file.type || 'application/octet-stream',
      size: file.size,
    },
    throwOnError: true,
    signal,
  });

  return data;
};

export const uploadAttachment = async ({
  slug,
  file,
  signal,
}: UploadAttachmentInput): Promise<{ id: string }> => {
  const { id, url, headers } = await grant(slug, file, signal);

  const put = await send(url, { method: 'PUT', headers, body: file, signal });

  if (!put.ok) {
    throw new Error(
      t('common.uploadAttachment.failed', { status: put.status }),
    );
  }

  return { id };
};
