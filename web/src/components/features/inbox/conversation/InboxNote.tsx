import type { ReactNode } from 'react';

import { AgentThreadLink } from '@/components/features/inbox/conversation/AgentThreadLink';
import { ConnectionCard } from '@/components/features/inbox/conversation/connection/ConnectionCard';
import type { Deciding } from '@/components/features/inbox/conversation/Conversation';
import { InboxNoteBody } from '@/components/features/inbox/conversation/InboxNoteBody';
import { InboxWork } from '@/components/features/inbox/conversation/InboxWork';
import { MovedByPerson } from '@/components/features/inbox/conversation/MovedByPerson';
import { connectionDecisionId } from '@/components/features/inbox/conversation/noteDecisions';
import { PromptDisclosure } from '@/components/features/inbox/conversation/PromptDisclosure';
import { StationTag } from '@/components/features/inbox/conversation/StationTag';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import { useSession } from '@/hooks/api/useSession';
import { useJournalSight } from '@/hooks/useJournalSight';
import {
  ARRIVING,
  type ConversationItem,
  type Note,
  type RunJournal,
} from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

type InboxNoteProps = {
  note: Note;
  stationCount: number;
  worked: readonly RunJournal[];
  teamId: string | undefined;
  about: ConversationItem['about'];
  resolved: ConversationItem['resolved'];
  deciding?: Deciding;
  outdated?: boolean;
  suggestion?: ReactNode;
  arrived?: boolean;
  prompt?: string;
};

export function InboxNote({
  note,
  stationCount,
  worked,
  teamId,
  about,
  resolved,
  deciding,
  outdated = false,
  suggestion,
  arrived = false,
  prompt,
}: InboxNoteProps) {
  const { data: session } = useSession();
  const sight = useJournalSight();
  const arriving = arrived ? ARRIVING : undefined;

  const shows = note.form === 'setup' && nonEmpty(teamId);
  const connection = note.connection;

  return (
    <li
      ref={sight(nonEmpty(note.runId) ? [note.runId] : [])}
      data-note={note.position}
      className={cn('flex flex-col gap-1.5', arriving)}
    >
      {!shows && (
        <StationTag
          name={note.station}
          color={note.stationColor}
          position={note.stationPosition}
          count={stationCount}
        />
      )}

      {nonEmpty(prompt) && <PromptDisclosure prompt={prompt} />}

      {worked.length > 0 && <InboxWork journals={worked} />}

      <InboxNoteBody
        note={note}
        teamId={teamId}
        about={about}
        resolved={resolved}
        deciding={deciding}
        outdated={outdated}
        viewerId={session?.user.id ?? null}
      />

      <MovedByPerson note={note} />

      {note.agentThread && (
        <AgentThreadLink thread={note.agentThread} teamId={teamId} />
      )}

      {connection && (
        <div className="mt-1.5">
          <Dockable id={connectionDecisionId(note)}>
            <ConnectionCard
              connection={connection}
              teamId={teamId}
              viewer={session?.user.id ?? null}
              outdated={outdated}
            />
          </Dockable>
        </div>
      )}

      <AttachmentTiles attachments={note.attachments} />

      {suggestion}
    </li>
  );
}
