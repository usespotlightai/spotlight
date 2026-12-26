import { type SubmitEvent, useId, useState } from 'react';

import {
  AgentDraftFields,
  FIELD_LABEL,
} from '@/components/features/agents/AgentDraftFields';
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
  type AgentDraft,
  LONGEST_AGENT_ROLE,
  nameTaken,
  newAgentDraft,
} from '@/lib/agent-draft';
import { t } from '@/lib/i18n';
import type { Team } from '@/lib/team';

export type CreateAgent = (teamId: string, draft: AgentDraft) => void;

type NewAgentFormProps = {
  teams: readonly Team[];
  onCreate: CreateAgent;
};

function NewAgentForm({ teams, onCreate }: NewAgentFormProps) {
  const id = useId();
  const agents = teams.flatMap((team) => team.agents ?? []);
  const takenNames = agents.map((agent) => agent.name);
  const [draft, setDraft] = useState(() =>
    newAgentDraft(agents.map((agent) => agent.look)),
  );
  const [chosen, setChosen] = useState(() => teams.at(0)?.id ?? null);
  const ready =
    draft.name !== '' && chosen !== null && !nameTaken(draft.name, takenNames);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();

    if (ready) {
      onCreate(chosen, { ...draft, role: draft.role.trim() });
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="-m-1 flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-1">
        <AgentDraftFields
          draft={draft}
          takenNames={takenNames}
          onChange={setDraft}
        />

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-role`} className={FIELD_LABEL}>
            <Translated
              message="agents.newAgentDialog.role"
              parts={{
                optional: (
                  <span className="font-normal text-muted-foreground" />
                ),
              }}
            />
          </label>
          <FieldInput
            id={`${id}-role`}
            name="role"
            autoComplete="off"
            maxLength={LONGEST_AGENT_ROLE}
            placeholder={t('agents.newAgentDialog.rolePlaceholder')}
            value={draft.role}
            onChange={(event) =>
              setDraft({ ...draft, role: event.target.value })
            }
          />
        </div>

        {teams.length > 1 && (
          <div className="flex items-center justify-between gap-3">
            <span className={FIELD_LABEL}>
              {t('agents.newAgentDialog.team')}
            </span>
            <ChoiceSelect
              label={t('agents.newAgentDialog.team')}
              choices={teams.map((team) => ({
                value: team.id,
                label: team.name,
              }))}
              value={chosen}
              placeholder={t('agents.newAgentDialog.team')}
              clearable={false}
              onChange={setChosen}
              className="w-40"
            />
          </div>
        )}
      </div>

      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>
          {t('common.action.cancel')}
        </DialogClose>
        <Button type="submit" disabled={!ready}>
          {t('agents.newAgentDialog.confirm')}
        </Button>
      </DialogFooter>
    </form>
  );
}

type NewAgentDialogProps = NewAgentFormProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function NewAgentDialog({
  open,
  onOpenChange,
  onCreate,
  ...form
}: NewAgentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col">
        <DialogHeader>
          <DialogTitle>{t('agents.newAgentDialog.title')}</DialogTitle>
          <DialogDescription>
            {t('agents.newAgentDialog.description')}
          </DialogDescription>
        </DialogHeader>

        <NewAgentForm
          {...form}
          onCreate={(...created) => {
            onOpenChange(false);
            onCreate(...created);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
