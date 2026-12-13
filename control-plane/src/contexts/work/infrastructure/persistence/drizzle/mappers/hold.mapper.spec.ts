import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import {
  type HoldRow,
  holdOf,
} from '@work/infrastructure/persistence/drizzle/mappers/hold.mapper';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-16T09:00:00.000Z');
const LATER = new Date('2026-11-16T10:00:00.000Z');
const HEAD = { path: '/workspace/app', commit: 'c'.repeat(40) };

const openRow: HoldRow = {
  id: 'hold_1',
  workspaceId: 'workspace_1',
  taskId: 'task_1',
  stationId: 'station_build',
  heldBy: 'user_leon',
  chatId: null,
  fromRunId: null,
  verdict: 'not-right',
  turnRunIds: [],
  heldMoveTo: 'station_ship',
  heldMoveWhy: null,
  heldMoveHappening: null,
  fromHeads: [],
  toHeads: [],
  end: null,
  startedAt: NOW,
  endedAt: null,
};

const endedRow: HoldRow = {
  ...openRow,
  verdict: 'exploring',
  heldMoveTo: null,
  fromHeads: [HEAD],
  toHeads: [HEAD],
  end: 'continue',
  endedAt: LATER,
};

const rejected = (problem: string) =>
  new InconsistentStateError('hold', problem);

describe('holdOf', () => {
  it('reads an open hold with the move it holds', () => {
    const hold = holdOf(openRow);

    expect(hold.open).toBe(true);
    expect(hold.heldMove?.to.value).toBe('station_ship');
    expect(hold.verdict).toBe('not-right');
  });

  it('reads the summary and happening of the move it holds, so the line makes it for that happening on resume', () => {
    const hold = holdOf({
      ...openRow,
      heldMoveWhy: 'The pull request conflicts with its base branch',
      heldMoveHappening: 'github.pull_request.conflicted',
    });

    expect(hold.heldMove?.mover).toEqual({
      by: 'line',
      why: 'The pull request conflicts with its base branch',
      happening: Happening.of('github.pull_request.conflicted'),
    });
  });

  it('reads a held move kept before it named its happening as the line with no reason', () => {
    expect(holdOf(openRow).heldMove?.mover).toEqual({
      by: 'line',
      why: null,
      happening: null,
    });
  });

  it('reads an ended hold with its end, verdict and heads', () => {
    const hold = holdOf(endedRow);

    expect(hold.open).toBe(false);
    expect(hold.end).toBe('continue');
    expect(hold.verdict).toBe('exploring');
    expect(hold.endedAt).toEqual(LATER);
    expect(hold.toHeads.map((each) => each.parts)).toEqual([HEAD]);
  });

  it('rejects a hold ended without a resume, or with a resume while open', () => {
    const problem = rejected(
      'ended without a resume, or has a resume while open',
    );

    expect(() => holdOf({ ...endedRow, end: null })).toThrow(problem);
    expect(() => holdOf({ ...openRow, end: 'continue' })).toThrow(problem);
  });

  it('rejects an open hold with checkout heads', () => {
    expect(() => holdOf({ ...openRow, fromHeads: [HEAD] })).toThrow(
      rejected('has checkout heads while open'),
    );
  });

  it('rejects an open hold that is exploring', () => {
    expect(() => holdOf({ ...openRow, verdict: 'exploring' })).toThrow(
      rejected('is exploring while open'),
    );
  });

  it('rejects an ended hold that still holds a move', () => {
    expect(() => holdOf({ ...endedRow, heldMoveTo: 'station_ship' })).toThrow(
      rejected('holds a move after it ended'),
    );
  });

  it('keeps rejecting rows whose checks span the stored state', () => {
    expect(() =>
      holdOf({ ...endedRow, startedAt: new Date(LATER.getTime() + 1) }),
    ).toThrow(rejected('ended before it started'));
    expect(() => holdOf({ ...openRow, heldMoveTo: 'station_build' })).toThrow(
      rejected('holds a move to the station it is at'),
    );
  });
});
