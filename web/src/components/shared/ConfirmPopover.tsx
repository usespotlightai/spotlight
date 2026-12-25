import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { t } from '@/lib/i18n';

type ConfirmPopoverProps = {
  label: string;
  pendingLabel: string;
  pending: boolean;
  triggerVariant?: 'outline' | 'ghost';
  triggerAriaLabel?: string;
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  failure: string | null;
};

export function ConfirmPopover({
  label,
  pendingLabel,
  pending,
  triggerVariant = 'outline',
  triggerAriaLabel,
  title,
  body,
  confirmLabel,
  onConfirm,
  failure,
}: ConfirmPopoverProps) {
  const [open, setOpen] = useState(false);

  const confirm = () => {
    setOpen(false);
    onConfirm();
  };

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              variant={triggerVariant}
              size="sm"
              disabled={pending}
              aria-label={triggerAriaLabel}
            >
              {pending ? pendingLabel : label}
            </Button>
          }
        />
        <PopoverContent
          align="end"
          className="flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-3 p-3"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-medium text-foreground text-sm">{title}</h2>
            <p className="text-muted-foreground text-xs">{body}</p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t('shared.confirmPopover.cancel')}
            </Button>
            <Button variant="destructive" size="sm" onClick={confirm}>
              {confirmLabel}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {failure !== null && (
        <p
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          {failure}
        </p>
      )}
    </div>
  );
}
