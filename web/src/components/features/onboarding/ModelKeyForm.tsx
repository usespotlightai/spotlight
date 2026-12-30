import { type ReactNode, type SubmitEvent, useId, useState } from 'react';

import { FieldInput } from '@/components/shared/form/FieldInput';
import { Translated } from '@/components/shared/Translated';
import { Button } from '@/components/ui/button';
import { useSetModelKey } from '@/hooks/api/useSetModelKey';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { failureMessage } from '@/lib/request-failure';
import { isAdmin } from '@/lib/role';

const ANTHROPIC_KEYS = 'https://platform.claude.com/settings/keys';
const OPENAI_KEYS = 'https://platform.openai.com/api-keys';

type KeysPageProps = {
  href: string;
  children?: ReactNode;
};

function KeysPage({ href, children }: KeysPageProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className="rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {children}
    </a>
  );
}

type ModelKeyFormProps = {
  slug: string;
};

// Only an owner or admin can give the key. Everyone else reads whom to ask.
export function ModelKeyForm({ slug }: ModelKeyFormProps) {
  const { data: workspace } = useWorkspace(slug);
  const setKey = useSetModelKey(slug);
  const id = useId();
  const [key, setTyped] = useState('');

  if (!workspace) {
    return null;
  }

  if (!isAdmin(workspace.role)) {
    return (
      <p className="text-muted-foreground text-sm">
        {t('onboarding.modelKeyForm.askAdmin')}
      </p>
    );
  }

  const busy = setKey.isPending;
  const sendable = key.trim().length > 0 && !busy;

  const submit = (event: SubmitEvent) => {
    event.preventDefault();

    if (sendable) {
      setKey.mutate(key, { onSuccess: () => setTyped('') });
    }
  };

  return (
    <form onSubmit={submit} className="flex max-w-md flex-col gap-1.5">
      <label
        htmlFor={`${id}-key`}
        className="font-medium text-foreground text-xs"
      >
        {t('onboarding.modelKeyForm.label')}
      </label>
      <div className="flex items-center gap-2">
        <FieldInput
          id={`${id}-key`}
          name="model-key"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          aria-invalid={setKey.isError}
          aria-describedby={`${id}-help`}
          value={key}
          onChange={(event) => {
            setTyped(event.target.value);
            setKey.reset();
          }}
        />
        <Button type="submit" disabled={!sendable}>
          {busy
            ? t('onboarding.modelKeyForm.pending')
            : t('onboarding.modelKeyForm.save')}
        </Button>
      </div>
      <div id={`${id}-help`} className="text-muted-foreground text-xs">
        {setKey.isError ? (
          <p role="alert" className="text-destructive">
            {failureMessage(setKey.error)}
          </p>
        ) : (
          <p>
            <Translated
              message="onboarding.modelKeyForm.hint"
              parts={{
                anthropic: <KeysPage href={ANTHROPIC_KEYS} />,
                openai: <KeysPage href={OPENAI_KEYS} />,
              }}
            />
          </p>
        )}
      </div>
    </form>
  );
}
