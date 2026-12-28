// An item as the inbox of its person has it now.
export interface InboxedItem {
  readonly unread: boolean;
  readonly waits: boolean;
}

export const NoticeStanding = {
  // Whether a notice about an item that arrived for a person still goes out. There is no item once they lost access to it.
  goesOut(item: InboxedItem | null): boolean {
    return item !== null && item.unread && item.waits;
  },
};
