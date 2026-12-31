import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { HoldStart, Task } from '@work/domain/aggregates/task.aggregate';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';

export const holdStartOf = async (
  {
    ids,
    facts,
    access,
  }: {
    readonly ids: IdGeneratorPort;
    readonly facts: Pick<RunFactsPort, 'of'>;
    readonly access: Pick<WorkAccess, 'membersOf'>;
  },
  task: Task,
  line: LineMap,
  at: Date,
): Promise<Omit<HoldStart, 'by'>> => {
  const current = task.currentRunId;
  const ran = current ? firstOf(await facts.of([current])) : undefined;

  return {
    id: HoldId.of(ids.generate()),
    members: (await access.membersOf(line.teamId)) ?? TeamMembers.of([]),
    line,
    currentRunStarted: ran?.started ?? false,
    at,
  };
};
