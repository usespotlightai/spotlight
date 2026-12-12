import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { AttributeCorrections } from '@maintenance/application/services/attribute-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aSearchedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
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

const commentedOn = (id: string, lineId: string): Correction =>
  Correction.noted({
    id: CorrectionId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of(lineId),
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

const commented = (id: string): Correction => commentedOn(id, 'line_1');

const BUILT: ProducingRun = {
  runId: RunId.of('run_build'),
  lineId: LineId.of('line_1'),
  stationId: IMPLEMENTATION,
  orderedAt: new Date(AT.getTime() - 60_000),
  heads: [{ folder: 'api', started: 'c0', ended: 'c1' }],
  changed: [],
  pullRequestWrites: [],
};

const sweep = (
  patterns: readonly Pattern[],
  runs: readonly ProducingRun[] = [BUILT],
  classified: (correction: Correction) => Correction = (each) => each,
) => {
  const due = ['p_1', 'p_2', 'p_3'].map(commented).map(classified);
  const savedPatterns: Pattern[] = [];
  const saved: Correction[] = [];
  const done: string[] = [];
  const logged: unknown[] = [];
  const service = new AttributeCorrections(
    partial<CorrectionRepository>({
      unattributed: async () => due,
      save: async (correction) => {
        saved.push(correction);
      },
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
    partial<WorkPort>({ producingRuns: async () => [...runs] }),
    partial<LinesPort>({ line: async () => null }),
    { now: () => AT, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({
      info: (fields) => {
        logged.push(fields);
      },
    }),
  );

  return { service, savedPatterns, saved, done, logged };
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
    const { service, savedPatterns, done, logged } = sweep([
      aFiledPattern('p', AT),
    ]);

    await service.processDue();
    await service.processDue();

    expect(savedPatterns).toEqual([]);
    expect(done).toEqual([]);
    expect(logged).toEqual([
      { attributed: 0, held: 3, heldBy: { 'key-of-p (filed)': 3 } },
    ]);
  });

  it('attributes the corrections of the other lines past a line whose stored patterns cannot be read, and tries that line again later', async () => {
    const queue = [
      ...['p_1', 'p_2'].map(commented),
      commentedOn('q_1', 'line_2'),
    ];
    const done: string[] = [];
    const errors: unknown[] = [];
    const logged: unknown[] = [];
    const service = new AttributeCorrections(
      partial<CorrectionRepository>({
        unattributed: async () =>
          queue.filter((each) => !done.includes(each.id.value)),
        save: async () => {},
        attributed: async (ids) => {
          done.push(...ids.map((each) => each.value));
        },
      }),
      partial<PatternRepository>({
        ofLineLocked: async (lineId) => {
          if (lineId.value === 'line_1') {
            throw new InconsistentStateError(
              'pattern',
              'is about process, and its detector finds patterns about codebase',
            );
          }
          return [];
        },
      }),
      partial<WorkPort>({ producingRuns: async () => [BUILT] }),
      partial<LinesPort>({ line: async () => null }),
      { now: () => AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
      partial<LoggerPort>({
        info: (fields) => {
          logged.push(fields);
        },
        error: (fields) => {
          errors.push(fields);
        },
      }),
    );

    await service.processDue();

    expect(done).toEqual(['q_1']);
    expect(errors).toEqual([expect.objectContaining({ lineId: 'line_1' })]);
    expect(logged).toEqual([
      {
        attributed: 1,
        held: 2,
        heldBy: { 'a pattern stored inconsistently': 2 },
      },
    ]);
  });

  it('reaches the corrections queued behind a full page of held ones (R8-22c)', async () => {
    const ids = Array.from(
      { length: 201 },
      (_, at) => `q_${String(at).padStart(3, '0')}`,
    );
    const memberOf = (id: string) => ({
      correctionId: CorrectionId.of(id),
      taskId: TaskId.of('task_1'),
      stationId: StationId.of('station_build'),
      at: AT,
      by: 'person' as const,
    });
    const held = ids
      .slice(1, 200)
      .reduce(
        (pattern, id) => pattern.joined(memberOf(id), true),
        Pattern.ofCorrection({
          id: PatternId.of('held'),
          workspaceId: WorkspaceId.of('ws_1'),
          teamId: TeamId.of('team_1'),
          lineId: LineId.of('line_1'),
          key: 'held',
          summary: 'Held while its fix is filed',
          type: 'station',
          member: memberOf(ids[0] ?? ''),
          surfaces: true,
        }),
      )
      .filed({ kind: 'task', taskId: TaskId.of('fix_held') }, AT);
    const searched = Pattern.ofCorrection({
      id: PatternId.of('late'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'late',
      summary: 'Queued after the held ones',
      type: 'station',
      member: memberOf(ids[200] ?? ''),
      surfaces: true,
    });
    const queue = ids.map(commented);
    const done: string[] = [];
    const savedPatterns: Pattern[] = [];
    const service = new AttributeCorrections(
      partial<CorrectionRepository>({
        unattributed: async (limit, after) =>
          queue
            .filter((each) => !done.includes(each.id.value))
            .filter((each) => !after || each.id.value > after.id.value)
            .slice(0, limit),
        save: async () => {},
        attributed: async (attributed) => {
          done.push(...attributed.map((each) => each.value));
        },
      }),
      partial<PatternRepository>({
        ofLineLocked: async () => [held, searched],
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

    await service.processDue();

    expect(done).toEqual([ids[200]]);
    expect(savedPatterns.map((each) => each.key)).toEqual(['late']);
  });

  it('counts a review of the whole pull request against the run that wrote its title, in a pattern about that text (R8-22b)', async () => {
    const reviewing = StationId.of('station_review');
    const opened: ProducingRun = {
      ...BUILT,
      runId: RunId.of('run_opened'),
      stationId: reviewing,
      orderedAt: new Date(AT.getTime() - 30_000),
      heads: [],
      pullRequestWrites: [
        { repository: null, at: new Date(AT.getTime() - 20_000) },
      ],
    };
    const titles = Pattern.ofCorrection({
      id: PatternId.of('titles'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'pr-title-off-convention',
      summary: 'The pull request title leaves out the area',
      type: 'station',
      concerns: 'pull-request',
      member: {
        correctionId: CorrectionId.of('p_1'),
        taskId: TaskId.of('task_1'),
        stationId: StationId.of('station_build'),
        at: AT,
        by: 'person' as const,
      },
      surfaces: true,
    });
    const { service, savedPatterns, saved } = sweep(
      [titles],
      [BUILT, opened],
      (each) =>
        each.classifiedAs(
          patternClassification({
            key: 'pr-title-off-convention',
            summary: 'The pull request title leaves out the area',
            type: 'station',
          }),
        ),
    );

    await service.processDue();

    expect(
      savedPatterns.flatMap((each) =>
        each.members.map((member) => member.stationId),
      ),
    ).toEqual([reviewing]);
    expect(saved.map((each) => [each.id.value, each.runId.value])).toEqual([
      ['p_1', 'run_opened'],
      ['p_2', 'run_build'],
      ['p_3', 'run_build'],
    ]);
  });
});
