import type { ClipboardEvent, DragEvent } from 'react';

import type { AttachmentResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export type Attachment = AttachmentResponseDto;

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export type ImageSource =
  | { readonly blob: Blob }
  | { readonly url: string; readonly id: string };

export type PendingAttachment = {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  readonly contentType?: string;
  readonly imageSource: ImageSource | null;
} & (
  | { readonly state: 'uploading' }
  | {
      readonly state: 'ready';
      readonly id: string;
      readonly uploadedAt?: number;
      readonly restored?: boolean;
      // The device has the file as well: before its upload, and until it is sent.
      readonly onDevice?: 'waiting' | 'uploaded';
    }
  | { readonly state: 'failed'; readonly problem: string }
);

export const attachmentPath = (slug: string, attachmentId: string): string =>
  `/api/workspaces/${slug}/attachments/${encodeURIComponent(attachmentId)}`;

export type ImageAttachment = PendingAttachment & {
  readonly imageSource: ImageSource;
};

export const hasImage = (
  attachment: PendingAttachment,
): attachment is ImageAttachment => attachment.imageSource !== null;

export const uploadedImage = (
  slug: string,
  attachmentId: string,
  image: boolean,
): ImageSource | null =>
  image ? { url: attachmentPath(slug, attachmentId), id: attachmentId } : null;

export const filesOf = (
  attachments: readonly PendingAttachment[],
): Attachment[] =>
  attachments.flatMap((each) =>
    each.state === 'ready'
      ? [
          {
            id: each.id,
            name: each.name,
            size: each.size,
            contentType: each.contentType ?? '',
          },
        ]
      : [],
  );

export const downloadPath = (slug: string, attachmentId: string): string =>
  `${attachmentPath(slug, attachmentId)}?download=1`;

const DRAWN = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
]);

export const drawn = (contentType: string): boolean => DRAWN.has(contentType);

const UNITS: readonly ((size: number) => string)[] = [
  (size) => t('common.attachment.bytes', { size }),
  (size) => t('common.attachment.kilobytes', { size }),
  (size) => t('common.attachment.megabytes', { size }),
  (size) => t('common.attachment.gigabytes', { size }),
];

export const sized = (bytes: number): string => {
  let value = bytes;
  let unit = 0;

  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }

  const shown =
    unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;

  return UNITS[unit]?.(shown) ?? '';
};

export const sizeProblem = (file: { readonly size: number }): string | null =>
  file.size > MAX_ATTACHMENT_BYTES
    ? t('common.attachment.theFileIsTooLarge', {
        maxAttachmentBytes: sized(MAX_ATTACHMENT_BYTES),
      })
    : null;

export const carriesFiles = (carried: DataTransfer | null): boolean =>
  Boolean(carried?.types.includes('Files'));

const itemsOf = (carried: DataTransfer): DataTransferItemList | undefined =>
  carried.items;

export const filesIn = (carried: DataTransfer | null): File[] => {
  if (!carried) {
    return [];
  }

  if (carried.files.length > 0) {
    return Array.from(carried.files);
  }

  return Array.from(itemsOf(carried) ?? []).flatMap((item) => {
    const file = item.kind === 'file' ? item.getAsFile() : null;
    return file ? [file] : [];
  });
};

type Take = (files: readonly File[]) => void;

const took = (event: ClipboardEvent | DragEvent, files: File[], take: Take) => {
  if (files.length === 0) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  take(files);
};

export const allowFileDrop = (event: DragEvent): void => {
  if (carriesFiles(event.dataTransfer)) {
    event.preventDefault();
  }
};

export const dropFiles = (event: DragEvent, take: Take): void => {
  if (carriesFiles(event.dataTransfer)) {
    event.preventDefault();
    event.stopPropagation();
  }
  took(event, filesIn(event.dataTransfer), take);
};

export const pasteFiles = (event: ClipboardEvent, take: Take): void =>
  took(event, filesIn(event.clipboardData), take);
