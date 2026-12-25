import { type SubmitEvent, useId, useState } from 'react';

import { TokenAccessField } from '@/components/features/tokens/TokenAccessField';
import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { FieldInput } from '@/components/shared/form/FieldInput';
import { Translated } from '@/components/shared/Translated';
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
import {
  type CreatedWorkspaceToken,
  useCreateWorkspaceToken,
} from '@/hooks/api/useCreateWorkspaceToken';
import { FieldRefusal, messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { LONGEST_SLUG, sanitizeSlug, slugify } from '@/lib/slug';
import {
  expiryAfter,
  LIFETIMES,
  scopesOf,
  type TokenGrant,
  type TokenLevel,
  USUAL_LIFETIME,
} from '@/lib/token';

const LONGEST_DESCRIPTION = 255;

const LABEL = 'font-medium text-foreground text-xs';

type CreateTokenDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string | undefined;
  onCreated: (created: CreatedWorkspaceToken) => void;
};

export function CreateTokenDialog({
  open,
  onOpenChange,
  workspaceId,
  onCreated,
}: CreateTokenDialogProps) {
  const create = useCreateWorkspaceToken(workspaceId);
  const nameId = useId();
  const descriptionId = useId();
  const nameRefusalId = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [level, setLevel] = useState<TokenLevel>('configure');
  const [grants, setGrants] = useState<ReadonlySet<TokenGrant>>(new Set());
  const [lifetime, setLifetime] = useState<string | null>(USUAL_LIFETIME);

  const named = slugify(name);
  const busy = create.isPending || create.isSuccess;
  const nameRefusal =
    create.error instanceof FieldRefusal && create.error.field === 'name'
      ? create.error.message
      : null;

  const reset = () => {
    setName('');
    setDescription('');
    setLevel('configure');
    setGrants(new Set());
    setLifetime(USUAL_LIFETIME);
    create.reset();
  };

  const grant = (which: TokenGrant, granted: boolean) => {
    const next = new Set(grants);

    if (granted) {
      next.add(which);
    } else {
      next.delete(which);
    }

    setGrants(next);
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();

    if (!named || !nonEmpty(workspaceId) || busy) {
      return;
    }

    create.mutate(
      {
        name: named,
        description: description.trim(),
        scopes: scopesOf(level, grants),
        expiresAt: expiryAfter(lifetime),
      },
      {
        onSuccess: (created) => {
          onCreated(created);
          onOpenChange(false);
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(open) => !open && reset()}
    >
      <DialogContent className="flex flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t('tokens.createTokenDialog.createAToken')}
          </DialogTitle>
          <DialogDescription>
            {t('tokens.createTokenDialog.aTokenLetsTerraformOr')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
          <div className="-m-1 flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-1">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={nameId} className={LABEL}>
                {t('tokens.createTokenDialog.name')}
              </label>
              <FieldInput
                id={nameId}
                name="name"
                required
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder={'terraform'}
                maxLength={LONGEST_SLUG}
                disabled={busy}
                value={name}
                aria-invalid={nameRefusal !== null || undefined}
                aria-describedby={
                  nameRefusal === null ? undefined : nameRefusalId
                }
                onChange={(event) => {
                  setName(sanitizeSlug(event.target.value));
                  if (create.isError) create.reset();
                }}
              />
              {nameRefusal !== null && (
                <p
                  id={nameRefusalId}
                  role="alert"
                  className="text-destructive text-xs"
                >
                  {nameRefusal}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={descriptionId} className={LABEL}>
                <Translated
                  message="tokens.createTokenDialog.whatItIsFor"
                  parts={{
                    optional: (
                      <span className="font-normal text-muted-foreground" />
                    ),
                  }}
                />
              </label>
              <FieldInput
                id={descriptionId}
                name="description"
                autoComplete="off"
                placeholder={t(
                  'tokens.createTokenDialog.appliesThePlatformRepositoryFrom',
                )}
                maxLength={LONGEST_DESCRIPTION}
                disabled={busy}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>

            <TokenAccessField
              level={level}
              grants={grants}
              disabled={busy}
              onLevel={setLevel}
              onGrant={grant}
            />

            <div className="flex items-center justify-between gap-3">
              <span className={LABEL}>
                {t('tokens.createTokenDialog.expiresAfter')}
              </span>
              <ChoiceSelect
                label={t('tokens.createTokenDialog.expiresAfter')}
                choices={LIFETIMES}
                value={lifetime}
                placeholder={t('tokens.createTokenDialog.never')}
                onChange={setLifetime}
                disabled={busy}
                className="w-32"
              />
            </div>
          </div>

          {create.isError && nameRefusal === null && (
            <p role="alert" className="text-destructive text-xs">
              {messageOf(create.error)}
            </p>
          )}

          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {t('tokens.createTokenDialog.cancel')}
            </DialogClose>
            <Button type="submit" disabled={!named || busy}>
              {busy
                ? t('tokens.createTokenDialog.creating')
                : t('tokens.createTokenDialog.createToken')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
