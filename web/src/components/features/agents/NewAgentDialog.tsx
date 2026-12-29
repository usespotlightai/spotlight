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
import { useAddAgent } from '@/hooks/api/useAddAgent';
import {
  type AgentDraft,
  LONGEST_AGENT_ROLE,
  MOST_AGENTS,
  nameReserved,
  nameTaken,
  newAgentDraft,
} from '@/lib/agent-draft';
import type { AgentSettingsResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import type { Team } from '@/lib/team';

type NewAgentFormProps = {
  // Every team of the workspace, because two agents cannot share a name.
  teams: readonly Team[];
  // The team it is for. Without one, the person chooses.
  teamId?: string;
  onCreated: (agent: AgentSettingsResponseDto) => void;
};

function NewAgentForm({ teams, teamId, onCreated }: NewAgentFormProps) {
  const id = useId();
  const add = useAddAgent();
  const agents = teams.flatMap((team) => team.agents ?? []);
  // The agents can already include the one that this form creates.
  const submitted = add.isPending || add.isSuccess;
  const takenNames = submitted ? [] : agents.map((agent) => agent.name);
  const [draft, setDraft] = useState(() =>
    newAgentDraft(agents.map((agent) => agent.look)),
  );
  const [chosen, setChosen] = useState(() => teamId ?? teams.at(0)?.id ?? null);
  const full =
    !submitted &&
    (teams.find((team) => team.id === chosen)?.agents ?? []).length >=
      MOST_AGENTS;
  const ready =
    draft.name !== '' &&
    chosen !== null &&
    !full &&
    !submitted &&
    !nameReserved(draft.name) &&
    !nameTaken(draft.name, takenNames);
  const problem = full
    ? t('agents.newAgentDialog.full', { most: MOST_AGENTS })
    : add.error?.message;

  // What was sent stays as it is. A reset would also lose the answer.
  const change = (next: AgentDraft) => {
    if (!submitted) {
      add.reset();
      setDraft(next);
    }
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();

    if (ready) {
      add.mutate({ teamId: chosen, draft }, { onSuccess: onCreated });
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
      {/* The agent jumps past its box, so there is room above it. */}
      <div className="-mx-1 -mt-6 -mb-1 flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-1 pt-6 pb-1">
        <AgentDraftFields
          draft={draft}
          takenNames={takenNames}
          creating={submitted}
          onChange={change}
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
            onChange={(event) => change({ ...draft, role: event.target.value })}
          />
        </div>

        {teamId === undefined && teams.length > 1 && (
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
              onChange={(team) => !submitted && setChosen(team)}
              className="w-40"
            />
          </div>
        )}
      </div>

      {nonEmpty(problem) && (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      )}

      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>
          {t('common.action.cancel')}
        </DialogClose>
        <Button type="submit" disabled={!ready}>
          {add.isPending
            ? t('agents.newAgentDialog.pending')
            : t('agents.newAgentDialog.confirm')}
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
  ...form
}: NewAgentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col">
        <DialogHeader>
          <DialogTitle>
            {form.teamId === undefined
              ? t('agents.newAgentDialog.title')
              : t('agents.newAgentDialog.nameTitle')}
          </DialogTitle>
          <DialogDescription>
            {form.teamId === undefined
              ? t('agents.newAgentDialog.description')
              : t('agents.newAgentDialog.nameDescription')}
          </DialogDescription>
        </DialogHeader>

        <NewAgentForm {...form} />
      </DialogContent>
    </Dialog>
  );
}
