import { createHash } from 'node:crypto';

import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  RunningVariant,
  StationVariantsPort,
} from '@work/application/ports/station-variants.port';
import type {
  CandidateLine,
  CandidateLines,
} from '@work/application/services/candidate-lines.service';
import { VariantLines } from '@work/application/services/variant-lines.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { armOf } from '@work/domain/value-objects/dispatch-variant';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const HASH = {
  sha256: (text: string) => createHash('sha256').update(text).digest('hex'),
};

const lineNamed = (name: string): LineMap =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of(name),
    stations: [
      stationOf({
        id: StationId.of('station_backlog'),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of('station_1'),
        key: StationKey.of('build'),
        name: StationName.of('Build'),
        position: 1,
        kind: 'work',
      }),
      stationOf({
        id: StationId.of('station_done'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 2,
        kind: 'completed',
      }),
    ],
  });

const LIVE = lineNamed('Live');
const VARIED = lineNamed('Varied');

const taskNumbered = (number: number) =>
  Task.add({
    line: LIVE,
    at: StationId.of('station_1'),
    title: TaskTitle.of(`Task ${number}`),
    rank: TaskRank.of('i'),
    now: new Date('2026-12-03T09:00:00.000Z'),
    newId: () => `task_${number}`,
  });

const onArm = (
  arm: 'live' | 'variant',
  variant: RunningVariant,
  tasks: readonly Task[],
): Task => {
  const found = tasks.find(
    (task) => armOf(variant, task.id.value, HASH.sha256) === arm,
  );

  if (!found) {
    throw new Error(`no task on the ${arm} arm`);
  }

  return found;
};

const VARIANT: RunningVariant = {
  id: 'canary_1',
  block: { key: 'build' },
  share: 0.3,
  openedAt: new Date('2026-12-03T08:00:00.000Z'),
};

const linesWith = (
  variant: RunningVariant | null,
  varied: CandidateLine = {
    ok: true,
    line: VARIED,
    station: stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('build'),
      name: StationName.of('Build'),
      position: 1,
      kind: 'work',
    }),
  },
) => {
  const withStation = vi.fn(async () => varied);
  const warn = vi.fn();

  return {
    lines: new VariantLines(
      partial<StationVariantsPort>({ at: async () => variant }),
      partial<CandidateLines>({ withStation }),
      HASH,
      { debug: () => {}, info: () => {}, warn, error: () => {} },
    ),
    withStation,
    warn,
  };
};

describe('VariantLines', () => {
  it('orders on the live line while the station runs no variant', async () => {
    const { lines } = linesWith(null);

    expect(await lines.forTask(taskNumbered(1), LIVE)).toEqual({
      line: LIVE,
      variant: null,
    });
  });

  it('splits tasks by their hash, about the variant’s share of them onto the variant, each task always the same way', async () => {
    const { lines } = linesWith(VARIANT);
    const tasks = Array.from({ length: 400 }, (_, at) => taskNumbered(at));

    const arms = await Promise.all(
      tasks.map(async (task) => (await lines.forTask(task, LIVE)).variant?.arm),
    );
    const again = await Promise.all(
      tasks.map(async (task) => (await lines.forTask(task, LIVE)).variant?.arm),
    );
    const varied = arms.filter((arm) => arm === 'variant').length;

    expect(again).toEqual(arms);
    expect(varied / tasks.length).toBeGreaterThan(0.24);
    expect(varied / tasks.length).toBeLessThan(0.36);
    expect(arms.every((arm) => arm === 'live' || arm === 'variant')).toBe(true);
  });

  it('gives a task on the variant arm the line with the variant’s station block, and one on the live arm the live line', async () => {
    const { lines, withStation } = linesWith(VARIANT);
    const tasks = Array.from({ length: 20 }, (_, at) => taskNumbered(at));
    const onVariant = onArm('variant', VARIANT, tasks);
    const onLive = onArm('live', VARIANT, tasks);

    expect(await lines.forTask(onVariant, LIVE)).toEqual({
      line: VARIED,
      variant: { id: 'canary_1', arm: 'variant' },
    });
    expect(withStation).toHaveBeenCalledWith(
      expect.objectContaining({ line: LIVE }),
      VARIANT.block,
    );
    expect(await lines.forTask(onLive, LIVE)).toEqual({
      line: LIVE,
      variant: { id: 'canary_1', arm: 'live' },
    });
  });

  it('keeps a task opened before the variant on the live line, out of the comparison', async () => {
    const { lines } = linesWith({
      ...VARIANT,
      share: 0.5,
      openedAt: new Date('2026-12-03T10:00:00.000Z'),
    });
    const tasks = Array.from({ length: 20 }, (_, at) => taskNumbered(at));

    for (const task of tasks) {
      expect(await lines.forTask(task, LIVE)).toEqual({
        line: LIVE,
        variant: null,
      });
    }
  });

  it('orders on the live line when the variant cannot be read', async () => {
    const lines = new VariantLines(
      partial<StationVariantsPort>({
        at: async () => {
          throw new Error('connection reset');
        },
      }),
      partial<CandidateLines>({}),
      HASH,
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    );

    expect(await lines.forTask(taskNumbered(1), LIVE)).toEqual({
      line: LIVE,
      variant: null,
    });
  });

  it('orders on the live line, out of the comparison, when the variant no longer fits the line', async () => {
    const { lines, warn } = linesWith(
      { ...VARIANT, share: 0.5 },
      {
        ok: false,
        problems: [
          ConfigurationProblem.of({
            path: '',
            at: FieldPath.of(['station']),
            reason: 'names a skill the team no longer has',
          }),
        ],
      },
    );
    const tasks = Array.from({ length: 20 }, (_, at) => taskNumbered(at));
    const onVariant = onArm('variant', { ...VARIANT, share: 0.5 }, tasks);

    expect(await lines.forTask(onVariant, LIVE)).toEqual({
      line: LIVE,
      variant: null,
    });
    expect(warn).toHaveBeenCalled();
  });
});
