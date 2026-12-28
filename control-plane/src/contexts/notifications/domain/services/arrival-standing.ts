// An item as the inbox of its person has it now.
export interface InboxedItem {
  readonly unread: boolean;
  // Whoever reads it reads it for everybody who is asked.
  readonly isReadTogether: boolean;
  readonly waits: boolean;
}

export const ArrivalStanding = {
  // Whether a notification about an item that arrived for a person still goes out. That a colleague read it does not
  // tell whether this person did, so it holds nothing back.
  goesOut(item: InboxedItem): boolean {
    return item.waits && (item.unread || item.isReadTogether);
  },
};
