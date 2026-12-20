export const GONE_ARCHIVE_HOLDERS = Symbol('GONE_ARCHIVE_HOLDERS');

// The owner of a working copy tells runs here when the work that holds its archives is deleted, in the transaction
// that deletes it. Archives with no holder can go at once, and the removal job finds them by this record, as it cannot
// read the owner's rows.
export interface GoneArchiveHoldersPort {
  gone(workspaceId: string, workingCopyKey: string): Promise<void>;
}
