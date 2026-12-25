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
  describeUnread,
  type LeftAccess,
  madeAccessOf,
  nothingLeft,
  wordingOf,
} from '@/lib/member-access';
import type { WorkspaceMember } from '@/lib/members';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import type { WorkspaceToken } from '@/lib/token';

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

  // Closed while it works, it could tell nobody that a token was not revoked.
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

type EndAccessProps = {
  slug: string;
  workspaceId: string | undefined;
  question: AccessQuestion;
  end: ReturnType<typeof useEndMemberAccess>;
  onDone: () => void;
};

function EndAccess({
  slug,
  workspaceId,
  question: { member, change },
  end,
  onDone,
}: EndAccessProps) {
  const tokens = useWorkspaceTokens(workspaceId);
  const trusts = useOidcTrusts(slug);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [round, setRound] = useState<Round>(FIRST_ROUND);
  const { left } = round;
  const wording = wordingOf(change);
  const checking = loading(tokens) || loading(trusts);
  const unread = describeUnread(
    left?.unread ?? { tokens: failed(tokens), trusts: failed(trusts) },
  );
  const made =
    left ?? madeAccessOf(member.id, tokens.data ?? [], trusts.data ?? []);
  const revoke = made.tokens.filter((each) => !kept.has(each.id));
  const busy = end.isPending;
  const found = left && describeLeft(change, member.name, left, round);

  const keep = (tokenId: string, keeps: boolean) => {
    const next = new Set(kept);
    if (keeps) {
      next.add(tokenId);
    } else {
      next.delete(tokenId);
    }
    setKept(next);
  };

  const work = (picked: {
    revoke: readonly WorkspaceToken[];
    unrevoked: readonly WorkspaceToken[];
  }) => {
    const tried = new Set([
      ...round.tried,
      ...picked.revoke.map((each) => each.id),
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
        keep: new Set([...kept, ...seen]),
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
      work({ revoke: [], unrevoked: revoke });
      return;
    }
    if (failed(tokens)) {
      void tokens.refetch();
    }
    if (failed(trusts)) {
      void trusts.refetch();
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {left ? wording.done(member.name) : wording.title(member.name)}
        </DialogTitle>
        {!left && <DialogDescription>{wording.description}</DialogDescription>}
      </DialogHeader>

      {found !== null && <Message key={round.number}>{found}</Message>}

      {!left && checking && (
        <p role="status" className="text-muted-foreground text-sm">
          Checking for tokens…
        </p>
      )}

      {unread !== null && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {left && found === null ? (
            <Message key={round.number}>{unread}</Message>
          ) : (
            <p>{unread}</p>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy || tokens.isFetching || trusts.isFetching}
            onClick={checkAgain}
          >
            Check again
          </Button>
        </div>
      )}

      <MadeAccessList
        name={member.name}
        made={made}
        certain={!left?.unread.tokens}
        kept={kept}
        disabled={busy}
        onKeep={keep}
      />

      {!left && (
        <p className="text-muted-foreground text-sm">
          Invitations they sent stop working. Their runs, schedules and hooks go
          on. Tokens made by others that they may have copied are not listed.
        </p>
      )}

      {end.isError && nonEmpty(end.error.message) && (
        <Message>{end.error.message}</Message>
      )}

      <DialogFooter>
        <DialogClose disabled={busy} render={<Button variant="outline" />}>
          {left ? 'Close' : 'Cancel'}
        </DialogClose>
        {(!left || revoke.length > 0) && (
          <Button
            variant="destructive"
            disabled={busy || (!left && checking)}
            onClick={() => work({ revoke, unrevoked: [] })}
          >
            {busy
              ? left
                ? 'Working…'
                : wording.busy
              : confirmLabel(change, revoke.length, left !== null)}
          </Button>
        )}
      </DialogFooter>
    </>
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
