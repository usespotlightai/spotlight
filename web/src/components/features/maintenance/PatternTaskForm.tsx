import { type SubmitEvent, useRef, useState } from 'react';

import { StationDeliveryWarning } from '@/components/features/maintenance/StationDeliveryWarning';
import { AutoGrowTextarea } from '@/components/shared/form/AutoGrowTextarea';
import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import type { PatternTaskDraft, PatternTaskEdit } from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';

const MAX_TITLE = 200;

const editOf = (
  title: string,
  stationId: string,
  description: string | null,
): PatternTaskEdit =>
  description === null
    ? { title: title.trim(), stationId }
    : { title: title.trim(), stationId, description: description.trim() };

type PatternTaskFormProps = {
  draft: PatternTaskDraft;
  onFile: (task: PatternTaskEdit) => Promise<unknown>;
  onCancel: () => void;
};

export function PatternTaskForm({
  draft,
  onFile,
  onCancel,
}: PatternTaskFormProps) {
  const [title, setTitle] = useState(draft.title);
  const [stationId, setStationId] = useState(draft.stationId);
  const description = useRef<string | null>(null);
  const [filing, setFiling] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const chosen = draft.stations.find((each) => each.id === stationId);
  // A station from which no pull request can open is refused, so the form does not offer to file there.
  const unfileable =
    !title.trim() ||
    stationId === null ||
    chosen?.delivers === 'never' ||
    filing;

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (unfileable) {
      return;
    }

    const edit = editOf(title, stationId, description.current);

    setFiling(true);
    setRefusal(null);
    try {
      await onFile(edit);
    } catch (thrown) {
      setRefusal(messageOf(thrown));
    }
    setFiling(false);
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-3"
    >
      <ChoiceSelect
        input
        label={t('maintenance.patternTaskForm.stationLabel')}
        placeholder={t('maintenance.patternTaskForm.stationPlaceholder')}
        clearable={false}
        choices={draft.stations.map((each) => ({
          value: each.id,
          label: each.name,
        }))}
        value={stationId}
        onChange={(chose) => {
          setStationId(chose);
          setRefusal(null);
        }}
      />
      {nonEmpty(chosen?.note) && (
        <StationDeliveryWarning
          warning={chosen.note}
          delivers={chosen.delivers}
        />
      )}

      <AutoGrowTextarea
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
          setRefusal(null);
        }}
        placeholder={t('maintenance.patternTaskForm.titleLabel')}
        aria-label={t('maintenance.patternTaskForm.titleLabel')}
        maxLength={MAX_TITLE}
        className="font-medium text-base text-foreground leading-6"
      />

      <ScrollArea
        className="max-h-[50vh] rounded-md border border-border"
        contentClassName="px-3 py-2"
      >
        <MarkdownEditor
          initialValue={draft.description}
          onChange={(written) => {
            description.current = written;
          }}
          placeholder={t('maintenance.patternTaskForm.descriptionPlaceholder')}
          ariaLabel={t('maintenance.patternTaskForm.descriptionLabel')}
          className="min-h-24 border-none bg-transparent p-0"
          placeholderClassName="top-0 left-0"
        />
      </ScrollArea>

      {nonEmpty(refusal) && (
        <p role="alert" className="text-destructive text-xs">
          {refusal}
        </p>
      )}

      <DialogFooter className="sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('common.action.cancel')}
        </Button>
        <Button type="submit" disabled={unfileable}>
          {t('maintenance.patternTaskForm.confirm')}
        </Button>
      </DialogFooter>
    </form>
  );
}
