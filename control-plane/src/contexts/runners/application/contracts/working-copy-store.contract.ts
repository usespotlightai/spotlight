// Where the hosts of a pull pool or trust keep the working copies of runs, as other contexts read it.
export interface WorkingCopyStoreContract {
  readonly store: string;
  readonly base: string | null;
}

// The store as Runs checks an archive against it: formerBase is the base that base replaced in the same store, which a
// working copy opened before the change still descends from.
export interface KeptWorkingCopyStoreContract extends WorkingCopyStoreContract {
  readonly formerBase: string | null;
}
