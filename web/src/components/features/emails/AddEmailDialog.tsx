import { type SubmitEvent, useId, useState } from 'react';

import { FieldInput } from '@/components/shared/form/FieldInput';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAddMyEmail } from '@/hooks/api/useAddMyEmail';
import { t } from '@/lib/i18n';

const LONGEST_EMAIL = 254;

type AddEmailDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function AddEmailDialog({ open, onOpenChange }: AddEmailDialogProps) {
  const add = useAddMyEmail();
  const emailId = useId();
  const [email, setEmail] = useState('');

  const written = email.trim();
  const busy = add.isPending || add.isSuccess;

  const submit = (event: SubmitEvent) => {
    event.preventDefault();

    if (!written || busy) {
      return;
    }

    add.mutate(written, { onSuccess: () => onOpenChange(false) });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(open) => {
        if (!open) {
          setEmail('');
          add.reset();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('emails.addEmailDialog.addAnEmail')}</DialogTitle>
          <DialogDescription>
            {t('emails.addEmailDialog.spotlightWillSendAVerification')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="contents">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={emailId}
              className="font-medium text-foreground text-xs"
            >
              {t('emails.addEmailDialog.email')}
            </label>
            <FieldInput
              id={emailId}
              name="email"
              type="email"
              required
              autoFocus
              autoComplete="email"
              spellCheck={false}
              placeholder={'you@work.example.com'}
              maxLength={LONGEST_EMAIL}
              disabled={busy}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {t('emails.addEmailDialog.cancel')}
            </DialogClose>
            <Button type="submit" disabled={!written || busy}>
              {busy
                ? t('emails.addEmailDialog.sending')
                : t('emails.addEmailDialog.sendVerificationLink')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
