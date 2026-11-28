import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import type { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

type RequesterColumns = Pick<
  typeof run.$inferSelect,
  | 'requesterOwner'
  | 'requesterKind'
  | 'requesterId'
  | 'requesterToken'
  | 'teamId'
>;

export const RunRequesterPersistence = {
  fromRow(row: RequesterColumns): RunRequester {
    return RunRequester.of({
      owner: row.requesterOwner,
      kind: row.requesterKind,
      id: row.requesterId,
      token: row.requesterToken,
      team: nonEmpty(row.teamId) ? TeamId.of(row.teamId) : null,
    });
  },
};
