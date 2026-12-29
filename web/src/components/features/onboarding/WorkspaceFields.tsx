import { useId } from 'react';

import { FieldInput } from '@/components/shared/form/FieldInput';
import { t } from '@/lib/i18n';
import { WORKSPACE_URL_PREFIX } from '@/lib/workspace';

type WorkspaceFieldsProps = {
  name: string;
  slug: string;
  onNameChange: (name: string) => void;
  onSlugChange: (slug: string) => void;
};

export function WorkspaceFields({
  name,
  slug,
  onNameChange,
  onSlugChange,
}: WorkspaceFieldsProps) {
  const nameId = useId();
  const slugId = useId();
  const prefixId = useId();

  return (
    <>
      <label htmlFor={nameId} className="sr-only">
        {t('pages.createWorkspace.workspaceName')}
      </label>
      <FieldInput
        id={nameId}
        name="name"
        type="text"
        required
        autoComplete="off"
        placeholder={t('pages.createWorkspace.workspaceName')}
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        className="h-9 bg-card"
      />

      <label htmlFor={slugId} className="sr-only">
        {t('pages.createWorkspace.workspaceUrl')}
      </label>
      <div className="flex h-9 items-center rounded-md border-[0.5px] border-border bg-card pl-2.5 text-sm focus-within:border-input">
        <span id={prefixId} className="text-muted-foreground">
          {WORKSPACE_URL_PREFIX}
        </span>
        <input
          id={slugId}
          name="slug"
          type="text"
          required
          autoComplete="off"
          aria-describedby={prefixId}
          value={slug}
          onChange={(event) => onSlugChange(event.target.value)}
          className="h-full min-w-0 flex-1 bg-transparent pr-2.5 text-foreground outline-none"
        />
      </div>
    </>
  );
}
