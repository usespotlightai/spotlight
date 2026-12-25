import { type SubmitEvent, useState } from 'react';

import { InviteEmailsField } from '@/components/features/members/InviteEmailsField';
import { TeamsSelect } from '@/components/features/members/TeamsSelect';
import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { Button } from '@/components/ui/button';
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { InviteToWorkspaceRequestDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import {
  INVITE_ROLES,
  type InviteRole,
  MAX_INVITED_AT_ONCE,
  parseEmails,
  USUAL_INVITE_ROLE,
} from '@/lib/members';
import type { Team } from '@/lib/team';

const LABEL = 'font-medium text-foreground text-xs';

const CONTROL = 'w-44';

type InviteFormProps = {
  teams: readonly Team[];
  teamIds: readonly string[];
  sending: boolean;
  onSend: (spec: InviteToWorkspaceRequestDto) => void;
};

export function InviteForm({
  teams,
  teamIds,
  sending,
  onSend,
}: InviteFormProps) {
  const [emails, setEmails] = useState('');
  const [checked, setChecked] = useState(false);
  const [role, setRole] = useState<InviteRole>(USUAL_INVITE_ROLE);
  const [chosen, setChosen] = useState<string[]>([...teamIds]);

  const parsed = parseEmails(emails);
  const tooMany = parsed.valid.length > MAX_INVITED_AT_ONCE;

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    setChecked(true);

    if (parsed.valid.length === 0 || parsed.invalid.length > 0 || tooMany) {
      return;
    }

    onSend({ emails: parsed.valid, role, teamIds: chosen });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('members.inviteForm.invitePeople')}</DialogTitle>
        <DialogDescription>
          {t('members.inviteForm.spotlightEmailsALinkTo')}
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={submit} className="contents">
        <InviteEmailsField
          value={emails}
          onChange={setEmails}
          onBlur={() => setChecked(emails.trim().length > 0)}
          invalid={checked ? parsed.invalid : []}
          disabled={sending}
        />

        <div className="flex items-center justify-between gap-3">
          <span className={LABEL}>{t('members.inviteForm.inviteAs')}</span>
          <ChoiceSelect
            label={t('members.inviteForm.inviteAs')}
            choices={INVITE_ROLES}
            value={role}
            placeholder={t('members.inviteForm.member')}
            clearable={false}
            onChange={(next) => {
              const picked = INVITE_ROLES.find((each) => each.value === next);

              if (picked !== undefined) {
                setRole(picked.value);
              }
            }}
            disabled={sending}
            className={CONTROL}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className={LABEL}>{t('members.inviteForm.teams')}</span>
          <TeamsSelect
            teams={teams}
            value={chosen}
            onChange={setChosen}
            disabled={sending}
            className={CONTROL}
          />
        </div>

        {tooMany && (
          <p role="alert" className="text-destructive text-xs">
            {t('members.inviteForm.tooMany', {
              count: parsed.valid.length,
              most: MAX_INVITED_AT_ONCE,
            })}
          </p>
        )}

        <DialogFooter>
          <DialogClose disabled={sending} render={<Button variant="outline" />}>
            {t('members.inviteForm.cancel')}
          </DialogClose>
          <Button
            type="submit"
            disabled={sending || tooMany || parsed.valid.length === 0}
          >
            {sending
              ? t('members.inviteForm.sending')
              : t('members.inviteForm.sendInvites')}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
