import { CircleAlert, LoaderCircle } from 'lucide-react';

import { AttachmentChip } from '@/components/shared/attachment/AttachmentChip';
import { ChipRemoveButton } from '@/components/shared/attachment/ChipRemoveButton';
import { ImagePreview } from '@/components/shared/attachment/ImagePreview';
import { type PendingAttachment, sized } from '@/lib/attachment';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const detailOf = (attachment: PendingAttachment): string =>
  attachment.state === 'ready' && attachment.onDevice === 'waiting'
    ? t('shared.pendingAttachmentChip.notUploadedYet')
    : sized(attachment.size);

type PendingAttachmentChipProps = {
  attachment: PendingAttachment;
  onRemove: () => void;
};

export function PendingAttachmentChip({
  attachment,
  onRemove,
}: PendingAttachmentChipProps) {
  const failed = attachment.state === 'failed';

  const lead =
    attachment.state === 'uploading' ? (
      <LoaderCircle
        className="size-4 animate-spin"
        aria-label={t('shared.pendingAttachmentChip.uploading')}
      />
    ) : failed ? (
      <CircleAlert className="size-4 text-destructive" aria-hidden />
    ) : attachment.imageSource ? (
      <ImagePreview
        source={attachment.imageSource}
        name={attachment.name}
        className="size-full object-cover"
      />
    ) : undefined;

  return (
    <AttachmentChip
      name={attachment.name}
      lead={lead}
      detail={
        failed ? (
          <span className="text-destructive">{attachment.problem}</span>
        ) : (
          detailOf(attachment)
        )
      }
      trailing={
        <ChipRemoveButton
          label={t('shared.pendingAttachmentChip.removeName', {
            name: attachment.name,
          })}
          onRemove={onRemove}
        />
      }
      className={cn('w-48 max-w-none', failed && 'border-destructive/40')}
    />
  );
}
