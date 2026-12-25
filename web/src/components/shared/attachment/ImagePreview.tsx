import { useState } from 'react';

import { MissingImage } from '@/components/shared/attachment/MissingImage';
import { ZoomableImage } from '@/components/shared/attachment/ZoomableImage';
import { useDeviceFile } from '@/hooks/useDeviceFile';
import { useObjectUrl } from '@/hooks/useObjectUrl';
import type { ImageSource } from '@/lib/attachment';
import { nonEmpty } from '@/lib/non-empty';

type ImagePreviewProps = {
  source: ImageSource;
  name: string;
  className?: string;
};

export function ImagePreview({ source, name, className }: ImagePreviewProps) {
  const onDevice = useDeviceFile('id' in source ? source.id : null);
  const blob = 'blob' in source ? source.blob : onDevice;
  const local = useObjectUrl(blob);
  const url = blob === null && 'url' in source ? source.url : local;
  const [failed, setFailed] = useState<string | null>(null);

  if (nonEmpty(url) && failed === url) {
    return <MissingImage name={name} />;
  }

  return nonEmpty(url) ? (
    <ZoomableImage
      src={url}
      name={name}
      loading="lazy"
      className={className}
      onError={() => setFailed(url)}
    />
  ) : null;
}
