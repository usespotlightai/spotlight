import type {
  AppliedCommit,
  AppliedCommitLedgerPort,
  AppliedCommitScope,
} from '@lines/application/ports/applied-commit-ledger.port';

export const appliedCommitsInMemory = (): AppliedCommitLedgerPort & {
  readonly recorded: AppliedCommit[];
} => {
  const recorded: AppliedCommit[] = [];
  const inScope = (applied: AppliedCommit, scope: AppliedCommitScope) =>
    scope.kind === 'line'
      ? applied.lineId.equals(scope.lineId)
      : scope.kind === 'team'
        ? applied.workspaceId.equals(scope.workspaceId) &&
          applied.teamId.equals(scope.teamId)
        : applied.workspaceId.equals(scope.workspaceId);

  return {
    recorded,
    record: async (applied) => {
      recorded.push(applied);
    },
    erase: async (scope) => {
      recorded.splice(
        0,
        recorded.length,
        ...recorded.filter((each) => !inScope(each, scope)),
      );
    },
  };
};
