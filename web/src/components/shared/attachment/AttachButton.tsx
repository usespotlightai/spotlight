import { Paperclip } from 'lucide-react';
import { type ReactNode, useRef } from 'react';

import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type AttachButtonProps = {
  onAttach: (files: File[]) => void;
  disabled?: boolean;
  label?: string;
  icon?: ReactNode;
  className?: string;
};

export function AttachButton({
  onAttach,
  disabled,
  label,
  icon,
  className,
}: AttachButtonProps) {
  const picker = useRef<HTMLInputElement>(null);

  const button = (
    <Button
      type="button"
      variant="outline"
      size={nonEmpty(label) ? 'md' : 'icon-md'}
      className={className}
      disabled={disabled}
      onClick={() => picker.current?.click()}
      aria-label={t('shared.attachButton.attachFiles')}
    >
      {icon ?? <Paperclip className="size-3.5" />}
      {label}
    </Button>
  );

  return (
    <>
      {nonEmpty(label) ? (
        button
      ) : (
        <Tooltip>
          <TooltipTrigger iconOnly render={button} />
          <TooltipContent>
            {t('shared.attachButton.attachFiles')}
          </TooltipContent>
        </Tooltip>
      )}

      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          onAttach(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
    </>
  );
}
