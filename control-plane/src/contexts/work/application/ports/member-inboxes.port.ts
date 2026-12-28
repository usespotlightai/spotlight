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
  // This person has opened it. Of a question that is known only of the first who did.
  readonly seenByThem: boolean;
  // Nobody has answered or settled it yet, and this person is one of those it asks.
  readonly waitsForThem: boolean;
  readonly askedAt: Date;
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
