import type { ReactNode } from 'react';

import { useDeviceFile } from '@/hooks/useDeviceFile';
import { useObjectUrl } from '@/hooks/useObjectUrl';
import { type Attachment, downloadPath } from '@/lib/attachment';

type DownloadLinkProps = {
  slug: string;
  attachment: Pick<Attachment, 'id' | 'name'>;
  label?: string;
  className?: string;
  children: ReactNode;
};

export function DownloadLink({
  slug,
  attachment: { id, name },
  label,
  className,
  children,
}: DownloadLinkProps) {
  const onDevice = useObjectUrl(useDeviceFile(id));

  return (
    <a
      href={onDevice ?? downloadPath(slug, id)}
      download={name}
      aria-label={label}
      className={className}
    >
      {children}
    </a>
  );
}
