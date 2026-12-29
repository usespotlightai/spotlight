export const MEMBER_INBOXES = Symbol('MEMBER_INBOXES');

export interface MemberInboxItem {
  readonly kind: 'task' | 'notice';
  readonly id: string;
  // Null for a notice about the whole workspace.
  readonly teamId: string | null;
  readonly title: string;
  readonly summary: string | null;
  // Of a question: nobody has opened it.
  readonly unread: boolean;
  // When a question was opened first, where that is known.
  readonly openedAt: Date | null;
  // This person has opened it. Of a question that is known only of the first who did.
  readonly seenByThem: boolean;
  // Nobody has answered or settled it yet, and this person is one of those it asks.
  readonly waitsForThem: boolean;
  readonly askedAt: Date;
  // When there was last something to tell about it: when it asked, or when something new failed since.
  readonly toldAt: Date;
  // When anything last happened to it, such as a message, which asks nothing.
  readonly movedAt: Date;
  // It asks this person only because the assignee of the task cannot act on the team now.
  readonly standsIn: boolean;
}

export interface MemberInbox {
  readonly personId: string;
  readonly teamsSeen: readonly string[];
  // An owner or admin, who gets the notices about the whole workspace.
  readonly isAdmin: boolean;
  readonly items: readonly MemberInboxItem[];
}

export interface MemberItem {
  readonly workspaceId: string;
  readonly personId: string;
  readonly kind: 'task' | 'notice';
  readonly id: string;
}

export interface MemberInboxesPort {
  of(workspaceId: string): Promise<readonly MemberInbox[]>;

  // As their inbox has it now. Null when they lost access to it, or it is not in their inbox any more.
  itemOf(item: MemberItem): Promise<MemberInboxItem | null>;
}
