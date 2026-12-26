import { FileIcon } from 'lucide-react';
import { useParams } from 'react-router';

import { DownloadLink } from '@/components/shared/attachment/DownloadLink';
import { ImageGallery } from '@/components/shared/attachment/ImageGallery';
import { ImagePreview } from '@/components/shared/attachment/ImagePreview';
import {
  type Attachment,
  attachmentPath,
  drawn,
  sized,
} from '@/lib/attachment';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

const TILE =
  'flex size-28 items-center justify-center overflow-hidden rounded-lg border border-border bg-card';

const kind = (name: string, contentType: string): string => {
  const dot = name.lastIndexOf('.');

  return dot > 0 ? name.slice(dot + 1) : (contentType.split('/')[1] ?? 'file');
};

export function AttachmentTiles({
  attachments,
}: {
  attachments: readonly Attachment[];
}) {
  const { slug } = useParams();

  if (!nonEmpty(slug) || attachments.length === 0) {
    return null;
  }

  return (
    <ImageGallery>
      <ul className="flex flex-wrap gap-3">
        {attachments.map((each) => {
          const shown = drawn(each.contentType);

          return (
            <li key={each.id} className="w-28">
              {shown ? (
                <span className={TILE}>
                  <ImagePreview
                    source={{
                      url: attachmentPath(slug, each.id),
                      id: each.id,
                    }}
                    name={each.name}
                    className="size-full object-cover"
                  />
                </span>
              ) : (
                <DownloadLink
                  slug={slug}
                  attachment={each}
                  label={each.name}
                  className={cn(TILE, 'transition-colors hover:bg-accent')}
                >
                  <span className="flex flex-col items-center gap-1 text-muted-foreground">
                    <FileIcon className="size-5" aria-hidden />
                    <span className="max-w-20 truncate font-medium text-[0.7rem] uppercase">
                      {kind(each.name, each.contentType)}
                    </span>
                  </span>
                </DownloadLink>
              )}

              <span
                title={each.name}
                className="mt-1 block truncate text-foreground text-xs"
              >
                {each.name}
              </span>
              <span className="block text-muted-foreground text-xs">
                {sized(each.size)}
              </span>
            </li>
          );
        })}
      </ul>
    </ImageGallery>
  );
}
