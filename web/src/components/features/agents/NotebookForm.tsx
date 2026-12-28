import { useState } from 'react';

import { FieldTextarea } from '@/components/shared/form/FieldTextarea';
import { Button } from '@/components/ui/button';
import { useReviseNotebook } from '@/hooks/api/useReviseNotebook';
import type { NotebookResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { LONGEST_NOTEBOOK } from '@/lib/notebook';

type NotebookFormProps = {
  agentId: string;
  name: string;
  // As it was when the person began to edit.
  initial: NotebookResponseDto;
  // What it is now.
  latest: number;
  onDone: () => void;
};

export function NotebookForm({
  agentId,
  name,
  initial,
  latest,
  onDone,
}: NotebookFormProps) {
  const [text, setText] = useState(initial.body);
  const revise = useReviseNotebook();
  const tooLong = text.length > LONGEST_NOTEBOOK;
  const changed = latest !== initial.revision;
  const note = tooLong
    ? t('agents.notebook.tooLong', {
        most: LONGEST_NOTEBOOK,
        length: text.length,
      })
    : changed
      ? t('agents.notebook.changed')
      : null;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        revise.mutate(
          { agentId, base: latest, body: text },
          { onSuccess: onDone },
        );
      }}
    >
      <FieldTextarea
        autoFocus
        aria-label={t('agents.notebook.label', { name })}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="max-h-none min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent px-5 py-2 leading-6"
      />

      {note !== null && (
        <p role="alert" className="px-5 pt-2 text-destructive text-xs">
          {note}
        </p>
      )}

      <div className="flex justify-end gap-2 px-5 py-3">
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('common.action.cancel')}
        </Button>
        <Button
          type="submit"
          disabled={tooLong || revise.isPending || text === initial.body}
        >
          {revise.isPending
            ? t('agents.notebook.saving')
            : t('agents.notebook.save')}
        </Button>
      </div>
    </form>
  );
}
