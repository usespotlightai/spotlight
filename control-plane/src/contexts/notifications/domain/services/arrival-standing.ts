// An item as the inbox of its person has it now.
export interface InboxedItem {
  readonly seenByThem: boolean;
  // Nobody has answered or settled it, and this person is one of those it asks.
  readonly waitsForThem: boolean;
}

export const ArrivalStanding = {
  // Whether a person is told of an item, when it is counted and when a notification about it goes out. That a colleague
  // opened it does not tell whether this person did, so it holds nothing back.
  asks(item: InboxedItem): boolean {
    return item.waitsForThem && !item.seenByThem;
  },
};
