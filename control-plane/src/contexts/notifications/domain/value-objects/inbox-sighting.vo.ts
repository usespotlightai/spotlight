import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export type InboxArrivalKind = 'task' | 'notice';

export interface InboxSighting {
  readonly person: UserId;
  // Null for a notice about the whole workspace.
  readonly teamId: TeamId | null;
  readonly itemId: string;
  readonly kind: InboxArrivalKind;
  readonly title: string;
  readonly summary: string | null;
  readonly asks: boolean;
  // Somebody has opened it, though perhaps not this person.
  readonly opened: boolean;
  // When that was, where it is known.
  readonly openedAt: Date | null;
  readonly askedAt: Date;
  // When there was last something to tell about it: when it asked, or when something new failed since.
  readonly toldAt: Date;
  // When anything last happened to it, such as a message, which asks nothing.
  readonly movedAt: Date;
  // It asks this person only because who should answer it cannot act now.
  readonly standsIn: boolean;
}

export interface InboxAnnouncement {
  readonly person: string;
  readonly itemId: string;
  // Null when a server of the last version counted it, which notes only when it last moved.
  readonly askedAt: Date | null;
  // Null when a server counted it that did not note this yet.
  readonly toldAt: Date | null;
  readonly movedAt: Date;
  // Somebody had opened it when it was counted last.
  readonly opened: boolean;
}

export interface InboxRecount {
  readonly requestedAt: Date;
  readonly attempts: number;
  readonly dueAt: Date | null;
  readonly waitingSince: Date | null;
}

export interface ArrivalLedgerer {
  readonly person: UserId;
  readonly teams: readonly TeamId[];
  // An owner or admin, who watches the notices about the whole workspace.
  readonly seesWorkspace: boolean;
}

// The whole workspace, watched as if it were one more team.
const WORKSPACE_WIDE = '*';

export const watcherKey = (person: string, teamId: string | null): string =>
  `${person}/${teamId ?? WORKSPACE_WIDE}`;

export const watcherKeysOf = (ledgerer: ArrivalLedgerer): string[] => [
  ...ledgerer.teams.map((team) =>
    watcherKey(ledgerer.person.value, team.value),
  ),
  ...(ledgerer.seesWorkspace ? [watcherKey(ledgerer.person.value, null)] : []),
];

export const announcementKey = (person: string, itemId: string): string =>
  `${person}/${itemId}`;
