import { useRef } from 'react';

import { ReviewerAvatar } from '@/components/features/review/ReviewerAvatar';
import { Composer } from '@/components/shared/form/Composer';
import { useOffsetHeight } from '@/hooks/useOffsetHeight';
import { t } from '@/lib/i18n';

const PROMPT = t('review.replyBox.placeholder');

type ReplyBoxProps = {
  label: string;
  keepAs: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onSubmit: (body: string) => void;
};

export function ReplyBox({
  label,
  keepAs,
  open,
  onOpenChange,
  pending,
  onSubmit,
}: ReplyBoxProps) {
  const content = useRef<HTMLDivElement>(null);
  const height = useOffsetHeight(content);

  return (
    <div
      style={height === null ? undefined : { height }}
      className="overflow-hidden transition-[height] duration-200 ease-out-quad motion-reduce:transition-none"
    >
      <div ref={content}>
        {open ? (
          <Composer
            label={label}
            keepAs={keepAs}
            placeholder={PROMPT}
            submitLabel={t('review.replyBox.submit')}
            avatar={<ReviewerAvatar />}
            pending={pending}
            onCancel={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        ) : (
          <button
            type="button"
            onClick={() => onOpenChange(true)}
            className="flex w-full gap-2 rounded-lg border-[0.5px] border-border bg-card px-2 py-1.5 text-left font-sans text-muted-foreground text-xs leading-5 shadow-xs outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70"
          >
            <span
              aria-hidden
              className="flex size-5 shrink-0 items-center justify-center *:size-5!"
            >
              <ReviewerAvatar />
            </span>
            {PROMPT}
          </button>
        )}
      </div>
    </div>
  );
}
