import { randomUUID } from 'node:crypto';

import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { OpenHeldPullRequests } from '@work/application/services/open-held-pull-requests.service';
import { OpenPullRequest } from '@work/application/services/open-pull-request.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { pullRequestOpeningHold } from '@work/infrastructure/persistence/drizzle/schemas/pull-request-opening-hold.schema';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { deleteRunnersOf } from './support/runners';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const MINUTE = 60_000;

class ShiftedClock implements ClockPort {
  readonly #system = new SystemClock();
  #shiftMs = 0;

  now(): Date {
    return new Date(this.#system.now().getTime() + this.#shiftMs);
  }

  sleep(ms: number, cancelled?: AbortSignal): Promise<void> {
    return this.#system.sleep(ms, cancelled);
  }

  shifted(ms: number): void {
    this.#shiftMs += ms;
  }
}

const clock = new ShiftedClock();

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let repository: string;
let resetsAt: Date | null = null;
const opened: string[] = [];

const held = async (taskId: string) =>
  db
    .select({ until: pullRequestOpeningHold.until })
    .from(pullRequestOpeningHold)
    .where(eq(pullRequestOpeningHold.taskId, taskId));

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(PULL_REQUESTS)
      .useValue(
        partial<PullRequestPort>({
          open: async (opening) => {
            if (resetsAt && clock.now().getTime() < resetsAt.getTime()) {
              throw new UpstreamLimitError(
                'GitHub would not open the pull request',
                resetsAt,
                403,
              );
            }
            opened.push(opening.title);
            return {
              url: `https://github.com/${repository}/pull/41`,
              number: 41,
              id: 4100,
              repository: opening.repository.value,
            };
          },
        }),
      )
      .overrideProvider(CLOCK)
      .useValue(clock),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `held-pr-${randomUUID().slice(0, 8)}`);
  repository = `acme/tidepool-${randomUUID().slice(0, 8)}`;

  const delivery = BUILT_IN_LINES.find(
    (each) => each.role?.equals(LineRole.DELIVERY) === true,
  );

  if (!delivery) {
    throw new Error('Spotlight ships no delivery line');
  }

  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: {
      ...delivery,
      repositories: [LineRepositoryConfig.of(Repository.of(repository))],
    },
    harness: HarnessId.of('claude-code'),
    newId: () => randomUUID(),
  });
  await app.get(DrizzleLineRepository).add(created);
  await projectStations(
    db,
    created.stations.map((each) => each.id.value),
  );
  line = mapOf(created);
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a pull request GitHub’s API limit kept a run from opening (e2e)', () => {
  it('is held until the limit resets, then Spotlight opens it on the task, once', async () => {
    const station = line.stationKeyed(StationKey.of('code-review'));

    if (!station) {
      throw new Error('the Delivery line has no code-review station');
    }

    const run = RunId.of(randomUUID());
    const task = Task.add({
      line,
      at: station.id,
      title: TaskTitle.of('Cache the services list'),
      rank: TaskRank.of('i'),
      now: clock.now(),
      newId: () => randomUUID(),
    }).assignRun(run, line);
    await tasks.add(task);

    resetsAt = new Date(clock.now().getTime() + 50 * MINUTE);

    const answered = await app.get(OpenPullRequest).open(
      { runId: run, taskId: task.id, stationId: station.id },
      {
        title: PullRequestTitle.of('Cache the services list'),
        body: 'Why.',
        repository: null,
      },
    );

    expect(answered).toEqual({ heldUntil: resetsAt });
    expect(await held(task.id.value)).toEqual([{ until: resetsAt }]);

    const job = app.get(OpenHeldPullRequests);

    clock.shifted(20 * MINUTE);
    await job.processDue();

    expect(opened).toEqual([]);

    clock.shifted(31 * MINUTE);
    await job.processDue();
    await job.processDue();

    expect(opened).toEqual(['Cache the services list']);
    expect(await held(task.id.value)).toEqual([]);
    expect(
      (await tasks.find(task.id))?.pullRequests.map((each) => each.value),
    ).toEqual([`https://github.com/${repository}/pull/41`]);
  });
});
