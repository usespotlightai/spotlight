import { useState } from 'react';

import { MadeAccessList } from '@/components/features/members/MadeAccessList';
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
import { useEndMemberAccess } from '@/hooks/api/useEndMemberAccess';
import { useOidcTrusts } from '@/hooks/api/useOidcTrusts';
import { useWorkspaceTokens } from '@/hooks/api/useWorkspaceTokens';
import { useDelayedValue } from '@/hooks/useDelayedValue';
import {
  type AccessChange,
  confirmLabel,
  describeLeft,
  type LeftAccess,
  madeAccessOf,
  wordingOf,
} from '@/lib/member-access';
import type { WorkspaceMember } from '@/lib/members';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';

const CLOSING_MS = 150;

export type AccessQuestion = {
  readonly member: Pick<WorkspaceMember, 'id' | 'name'>;
  readonly change: AccessChange;
};

type EndAccessDialogProps = {
  slug: string;
  workspaceId: string | undefined;
  question: AccessQuestion | null;
  onClose: () => void;
};

export function EndAccessDialog({
  slug,
  workspaceId,
  question,
  onClose,
}: EndAccessDialogProps) {
  const shown = useDelayedValue(question, CLOSING_MS);

  return (
    <Dialog
      open={question !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent>
        {shown && (
          <EndAccess
            key={`${shown.member.id} ${shown.change}`}
            slug={slug}
            workspaceId={workspaceId}
            question={shown}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type EndAccessProps = {
  slug: string;
  workspaceId: string | undefined;
  question: AccessQuestion;
  onDone: () => void;
};

function EndAccess({
  slug,
  workspaceId,
  question: { member, change },
  onDone,
}: EndAccessProps) {
  const tokens = useWorkspaceTokens(workspaceId);
  const trusts = useOidcTrusts(slug);
  const end = useEndMemberAccess(slug, workspaceId);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [left, setLeft] = useState<LeftAccess | null>(null);
  const wording = wordingOf(change);
  const checking = loading(tokens) || loading(trusts);
  const unchecked = failed(tokens) || failed(trusts);
  const made =
    left ?? madeAccessOf(member.id, tokens.data ?? [], trusts.data ?? []);
  const revoke = made.tokens.filter((each) => !kept.has(each.id));
  const busy = end.isPending;

  const keep = (tokenId: string, keeps: boolean) => {
    const next = new Set(kept);
    if (keeps) {
      next.add(tokenId);
    } else {
      next.delete(tokenId);
    }
    setKept(next);
  };

  const confirm = () =>
    end.mutate(
      {
        userId: member.id,
        change,
        changed: left !== null,
        revoke,
        keep: new Set([...kept, ...made.trusts.map((each) => each.id)]),
      },
      {
        onSuccess: (now) => {
          if (now.checked && now.tokens.length + now.trusts.length === 0) {
            onDone();
          } else {
            setLeft(now);
          }
        },
      },
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{wording.title(member.name)}</DialogTitle>
        {!left && <DialogDescription>{wording.description}</DialogDescription>}
      </DialogHeader>

      {left && (
        <p role="alert" className="text-destructive text-sm">
          {describeLeft(change, member.name, left)}
        </p>
      )}

      {!left && checking && (
        <p role="status" className="text-muted-foreground text-sm">
          Checking for tokens…
        </p>
      )}

      {!left && unchecked && <p className="text-sm">{wording.unchecked}</p>}

      <MadeAccessList
        name={member.name}
        made={made}
        kept={kept}
        disabled={busy}
        onKeep={keep}
      />

      {!left && (
        <p className="text-muted-foreground text-sm">
          Invitations they sent stop working. Their runs, schedules and hooks go
          on.
        </p>
      )}

      {end.isError && nonEmpty(end.error.message) && (
        <p role="alert" className="text-destructive text-sm">
          {end.error.message}
        </p>
      )}

      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>
          {left ? 'Close' : 'Cancel'}
        </DialogClose>
        {(!left || revoke.length > 0) && (
          <Button
            variant="destructive"
            disabled={busy || (!left && checking)}
            onClick={confirm}
          >
            {busy
              ? left
                ? 'Revoking…'
                : wording.busy
              : confirmLabel(change, revoke.length, left !== null)}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
