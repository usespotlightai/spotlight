import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { AttributeCorrections } from '@maintenance/application/services/attribute-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aSearchedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-03T03:00:00.000Z');
const IMPLEMENTATION = StationId.of('station_implementation');

const commented = (id: string): Correction =>
  Correction.noted({
    id: CorrectionId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_build'),
    taskId: TaskId.of('task_1'),
    runId: RunId.of('run_review'),
    source: 'review-comment',
    key: `comment:${id}`,
    text: 'No CHANGELOG entry per pull request',
    place: CorrectionPlace.of({ repository: Repository.of('acme/api') }),
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    at: AT,
  });

const BUILT: ProducingRun = {
  runId: RunId.of('run_build'),
  lineId: LineId.of('line_1'),
  stationId: IMPLEMENTATION,
  orderedAt: new Date(AT.getTime() - 60_000),
  heads: [{ folder: 'api', started: 'c0', ended: 'c1' }],
  changed: [],
};

const sweep = (patterns: readonly Pattern[]) => {
  const due = ['p_1', 'p_2', 'p_3'].map(commented);
  const savedPatterns: Pattern[] = [];
  const done: string[] = [];
  const service = new AttributeCorrections(
    partial<CorrectionRepository>({
      unattributed: async () => due,
      save: async () => {},
      attributed: async (ids) => {
        done.push(...ids.map((each) => each.value));
      },
    }),
    partial<PatternRepository>({
      ofLineLocked: async () => [...patterns],
      save: async (pattern) => {
        savedPatterns.push(pattern);
      },
    }),
    partial<WorkPort>({ producingRuns: async () => [BUILT] }),
    partial<LinesPort>({ line: async () => null }),
    { now: () => AT, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ info: () => {} }),
  );

  return { service, savedPatterns, done };
};

describe('attributing corrections recorded before attribution (R8-22)', () => {
  it('moves the members of a pattern and takes its corrections off the queue', async () => {
    const { service, savedPatterns, done } = sweep([aSearchedPattern('p', AT)]);

    await service.processDue();

    expect(
      savedPatterns.flatMap((each) =>
        each.members.map((member) => member.stationId),
      ),
    ).toEqual([IMPLEMENTATION, IMPLEMENTATION, IMPLEMENTATION]);
    expect(done).toEqual(['p_1', 'p_2', 'p_3']);
  });

  it('keeps on the queue the corrections of a pattern that keeps its members for now, and tries them later', async () => {
    const { service, savedPatterns, done } = sweep([aFiledPattern('p', AT)]);

    await service.processDue();
    await service.processDue();

    expect(savedPatterns).toEqual([]);
    expect(done).toEqual([]);
  });
});
