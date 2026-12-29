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
import { useWorkspaceInvites } from '@/hooks/api/useWorkspaceInvites';
import { useWorkspaceTokens } from '@/hooks/api/useWorkspaceTokens';
import { useDelayedValue } from '@/hooks/useDelayedValue';
import { t } from '@/lib/i18n';
import {
  type AccessChange,
  confirmLabel,
  describeLeft,
  describeUnread,
  type LeftAccess,
  madeAccessOf,
  NOTHING_TO_REVOKE,
  nothingLeft,
  type RevocableAccess,
  revokedByDefault,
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
  const end = useEndMemberAccess(slug, workspaceId);

  // Closed while it works, it could tell nobody that something was not revoked.
  return (
    <Dialog
      open={question !== null}
      onOpenChange={(open) => !open && !end.isPending && onClose()}
      onOpenChangeComplete={(open) => !open && end.reset()}
    >
      <DialogContent showCloseButton={!end.isPending}>
        {shown && (
          <EndAccess
            key={`${shown.member.id} ${shown.change}`}
            slug={slug}
            workspaceId={workspaceId}
            question={shown}
            end={end}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Round = {
  readonly number: number;
  readonly left: LeftAccess | null;
  readonly tried: ReadonlySet<string>;
  /** The trusts shown so far. */
  readonly seen: ReadonlySet<string>;
  readonly trustsRead: boolean;
};

const FIRST_ROUND: Round = {
  number: 0,
  left: null,
  tried: new Set(),
  seen: new Set(),
  trustsRead: false,
};

const toggled = (
  ids: ReadonlySet<string>,
  id: string,
  on: boolean,
): ReadonlySet<string> =>
  new Set(on ? [...ids, id] : [...ids].filter((each) => each !== id));

type EndAccessProps = {
  slug: string;
  workspaceId: string | undefined;
  question: AccessQuestion;
  end: ReturnType<typeof useEndMemberAccess>;
  onDone: () => void;
};

/** Each press of the button is a round: what it left over is asked about in the next one. */
function useEndAccess({
  slug,
  workspaceId,
  question: { member, change },
  end,
  onDone,
}: EndAccessProps) {
  const tokens = useWorkspaceTokens(workspaceId);
  const trusts = useOidcTrusts(slug);
  const invites = useWorkspaceInvites(slug);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  // The invites whose box somebody changed from its default.
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const [round, setRound] = useState<Round>(FIRST_ROUND);
  const { left } = round;
  const unread = describeUnread(
    left?.unread ?? {
      tokens: failed(tokens),
      trusts: failed(trusts),
      invites: failed(invites),
    },
  );
  const made =
    left ??
    madeAccessOf(member.id, {
      tokens: tokens.data ?? [],
      trusts: trusts.data ?? [],
      invites: invites.data ?? [],
    });
  const unwanted: ReadonlySet<string> = new Set(
    made.invites
      .filter((each) => revokedByDefault(each) !== changed.has(each.id))
      .map((each) => each.id),
  );
  const revoke: RevocableAccess = {
    tokens: made.tokens.filter((each) => !kept.has(each.id)),
    invites: made.invites.filter((each) => unwanted.has(each.id)),
  };

  const keep = (tokenId: string, keeps: boolean) => {
    setKept(toggled(kept, tokenId, keeps));
  };

  const toggleInvite = (inviteId: string) => {
    setChanged(toggled(changed, inviteId, !changed.has(inviteId)));
  };

  const work = (picked: {
    revoke: RevocableAccess;
    unrevoked: RevocableAccess;
  }) => {
    const tried = new Set([
      ...round.tried,
      ...picked.revoke.tokens.map((each) => each.id),
      ...picked.revoke.invites.map((each) => each.id),
    ]);
    const seen = new Set([
      ...round.seen,
      ...made.trusts.map((each) => each.id),
    ]);
    const trustsRead =
      round.trustsRead || (left ? !left.unread.trusts : !failed(trusts));

    end.mutate(
      {
        userId: member.id,
        name: member.name,
        change,
        changed: left !== null,
        ...picked,
        keep: new Set([
          ...kept,
          ...seen,
          ...made.invites.flatMap(({ id }) => (unwanted.has(id) ? [] : [id])),
        ]),
      },
      {
        onSuccess: (now) => {
          if (nothingLeft(now)) {
            onDone();
          } else {
            setRound({
              number: round.number + 1,
              left: now,
              tried,
              seen,
              trustsRead,
            });
          }
        },
      },
    );
  };

  const checkAgain = () => {
    if (left) {
      work({ revoke: NOTHING_TO_REVOKE, unrevoked: revoke });
      return;
    }
    if (failed(tokens)) {
      void tokens.refetch();
    }
    if (failed(trusts)) {
      void trusts.refetch();
    }
    if (failed(invites)) {
      void invites.refetch();
    }
  };

  return {
    left,
    round: round.number,
    found: left && describeLeft(change, member.name, left, round),
    checking: loading(tokens) || loading(trusts) || loading(invites),
    rechecking: tokens.isFetching || trusts.isFetching || invites.isFetching,
    unread,
    made,
    kept,
    keep,
    unwanted,
    toggleInvite,
    revoke,
    work,
    checkAgain,
  };
}

function EndAccess(props: EndAccessProps) {
  const { member, change } = props.question;
  const { isPending: busy, isError, error } = props.end;
  const access = useEndAccess(props);
  const { left, found, made } = access;
  const wording = wordingOf(change);

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {left ? wording.done(member.name) : wording.title(member.name)}
        </DialogTitle>
        {!left && <DialogDescription>{wording.description}</DialogDescription>}
      </DialogHeader>

      {found !== null && <Message key={access.round}>{found}</Message>}

      {!left && access.checking && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('members.endAccessDialog.checkingTokens')}
        </p>
      )}

      <UnreadAccess access={access} busy={busy} />

      <MadeAccessList
        name={member.name}
        made={made}
        unread={left?.unread}
        kept={access.kept}
        unwanted={access.unwanted}
        disabled={busy}
        onKeep={access.keep}
        onToggleInvite={access.toggleInvite}
      />

      {!left && (
        <p className="text-muted-foreground text-sm">
          {t('members.endAccessDialog.consequences')}
        </p>
      )}

      {isError && nonEmpty(error.message) && <Message>{error.message}</Message>}

      <EndAccessActions access={access} change={change} busy={busy} />
    </>
  );
}

type AccessPartProps = {
  access: ReturnType<typeof useEndAccess>;
  busy: boolean;
};

function UnreadAccess({
  access: { left, found, unread, round, rechecking, checkAgain },
  busy,
}: AccessPartProps) {
  if (unread === null) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      {left && found === null ? (
        <Message key={round}>{unread}</Message>
      ) : (
        <p>{unread}</p>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={busy || rechecking}
        onClick={checkAgain}
      >
        {t('members.endAccessDialog.checkAgain')}
      </Button>
    </div>
  );
}

function EndAccessActions({
  access: { left, checking, revoke, work },
  change,
  busy,
}: AccessPartProps & { change: AccessChange }) {
  const working = left
    ? t('members.endAccessDialog.pending')
    : wordingOf(change).busy;

  return (
    <DialogFooter>
      <DialogClose disabled={busy} render={<Button variant="outline" />}>
        {left ? t('common.action.close') : t('common.action.cancel')}
      </DialogClose>
      {(!left || revoke.tokens.length + revoke.invites.length > 0) && (
        <Button
          variant="destructive"
          disabled={busy || (!left && checking)}
          onClick={() => work({ revoke, unrevoked: NOTHING_TO_REVOKE })}
        >
          {busy ? working : confirmLabel(change, revoke, left !== null)}
        </Button>
      )}
    </DialogFooter>
  );
}

const takeFocus = (message: HTMLParagraphElement | null) => message?.focus();

/** Takes the focus when it appears, as the button that was pressed may be gone. */
function Message({ children }: { children: string }) {
  return (
    <p
      ref={takeFocus}
      role="alert"
      tabIndex={-1}
      className="text-destructive text-sm outline-none"
    >
      {children}
    </p>
  );
}
