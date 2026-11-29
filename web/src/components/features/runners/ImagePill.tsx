import { Tag } from '@/components/shared/Tag';
import { imageShortName } from '@/lib/runner';

type ImagePillProps = {
  image: string;
  title: string;
};

export function ImagePill({ image, title }: ImagePillProps) {
  return (
    <Tag
      title={title}
      size="compact"
      className="min-w-20 shrink-[100] text-foreground"
    >
      <span className="truncate">{imageShortName(image)}</span>
    </Tag>
  );
}
