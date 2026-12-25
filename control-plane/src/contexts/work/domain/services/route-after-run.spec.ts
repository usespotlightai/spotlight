import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { HandoverFor } from '@work/domain/services/handover-for';
import { routeAfterRun } from '@work/domain/services/route-after-run';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { describe, expect, it } from 'vitest';

const station = (
  id: string,
  name: string,
  position: number,
  over: Partial<Parameters<typeof stationOf>[0]> = {},
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(id.replace('_', '-')),
    name: StationName.of(name),
    position,
    color: '#a3a8b0',
    ...over,
  });

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    station('station_0', 'Backlog', 0, { kind: 'backlog' }),
    station('station_1', 'Triage', 1, {
      harness: HarnessId.of('dev'),
      routes: routesOf({
        stations: [StationId.of('station_2')],
        ends: true,
      }),
    }),
    station('station_2', 'Spec', 2, { harness: HarnessId.of('dev') }),
    station('station_3', 'Build', 3, { harness: HarnessId.of('dev') }),
    station('completed_1', 'Completed', 4, { kind: 'completed' }),
  ],
});

const NOTE = TaskNoteBody.of('Over to you.');
const FAILURE = TaskFailure.fromRun('exited');
const BUILD = StationId.of('station_3');
const GONE = StationId.of('station_gone');

const working = (deferredMoveTo: StationId | null) => ({
  awaitingReview: false,
  deferredMoveTo,
  onHold: false,
});

const waiting = (deferredMoveTo: StationId | null) => ({
  awaitingReview: true,
  deferredMoveTo,
  onHold: false,
});

const ASKED = ResolvedHandover.asked(NOTE, NOTE, [], false);

const endings: readonly [string, ResolvedHandover][] = [
  ['asks a person', ResolvedHandover.review(NOTE)],
  ['hands over the task as done', ResolvedHandover.done(NOTE)],
  ['fails', ResolvedHandover.failed(NOTE, FAILURE)],
];

describe('routeAfterRun', () => {
  it('passes the task on where the run passed it, whatever was deferred', () => {
    expect(
      routeAfterRun(
        ResolvedHandover.pass(StationId.of('station_2'), NOTE),
        LINE,
        working(BUILD),
      ),
    ).toMatchObject({ kind: 'advance', to: { id: StationId.of('station_2') } });
  });

  it.each(endings)(
    'takes the task where a move was deferred to when the run %s',
    (_, handover) => {
      expect(routeAfterRun(handover, LINE, working(BUILD))).toMatchObject({
        kind: 'deferredMove',
        to: { id: BUILD },
      });
    },
  );

  it('takes the task where a move was deferred to when the run passes it somewhere off the line', () => {
    expect(
      routeAfterRun(ResolvedHandover.pass(GONE, NOTE), LINE, working(BUILD)),
    ).toMatchObject({ kind: 'deferredMove', to: { id: BUILD } });
  });

  it('ends as the run handed over where the station deferred to has left the line', () => {
    expect(routeAfterRun(ASKED, LINE, working(GONE))).toEqual({
      kind: 'ask',
      failure: null,
      runAsked: true,
    });
    expect(
      routeAfterRun(
        ResolvedHandover.failed(NOTE, FAILURE),
        LINE,
        working(GONE),
      ),
    ).toEqual({
      kind: 'ask',
      failure: FAILURE,
      runAsked: false,
    });
    expect(
      routeAfterRun(ResolvedHandover.done(NOTE), LINE, working(GONE)),
    ).toMatchObject({
      kind: 'finish',
    });
  });

  it('ends as the run handed over with nothing deferred', () => {
    expect(routeAfterRun(ASKED, LINE, working(null))).toEqual({
      kind: 'ask',
      failure: null,
      runAsked: true,
    });
    expect(
      routeAfterRun(ResolvedHandover.review(NOTE), LINE, working(null)),
    ).toEqual({
      kind: 'ask',
      failure: null,
      runAsked: false,
    });
    expect(
      routeAfterRun(ResolvedHandover.done(NOTE), LINE, working(null)),
    ).toMatchObject({
      kind: 'finish',
    });
  });

  describe('while the task waits on a person', () => {
    it.each(endings)(
      'takes the task where a move was deferred to when the run %s',
      (_, handover) => {
        expect(routeAfterRun(handover, LINE, waiting(BUILD))).toMatchObject({
          kind: 'deferredMove',
          to: { id: BUILD },
        });
      },
    );

    it('detaches the task, still asked, with nothing deferred', () => {
      expect(
        routeAfterRun(ResolvedHandover.done(NOTE), LINE, waiting(null)),
      ).toEqual({
        kind: 'detach',
        failure: null,
      });
      expect(
        routeAfterRun(
          ResolvedHandover.failed(NOTE, FAILURE),
          LINE,
          waiting(null),
        ),
      ).toEqual({ kind: 'detach', failure: FAILURE });
    });

    it('never passes the task on where the run passed it', () => {
      expect(
        routeAfterRun(
          ResolvedHandover.pass(StationId.of('station_2'), NOTE),
          LINE,
          waiting(null),
        ),
      ).toEqual({ kind: 'detach', failure: null });
      expect(
        routeAfterRun(
          ResolvedHandover.pass(StationId.of('station_2'), NOTE),
          LINE,
          waiting(BUILD),
        ),
      ).toMatchObject({ kind: 'deferredMove', to: { id: BUILD } });
    });
  });

  it('asks a person where the task is on no line', () => {
    expect(
      routeAfterRun(ResolvedHandover.done(NOTE), null, working(BUILD)),
    ).toEqual({
      kind: 'ask',
      failure: null,
      runAsked: false,
    });
    expect(
      routeAfterRun(
        ResolvedHandover.pass(StationId.of('station_2'), NOTE),
        null,
        working(null),
      ).kind,
    ).toBe('ask');
  });

  it('asks a person for a run a person stopped, as no question of the run', () => {
    expect(routeAfterRun(HandoverFor.stopped(), LINE, working(null))).toEqual({
      kind: 'ask',
      failure: null,
      runAsked: false,
    });
  });

  it('keeps a task on hold where it is, whatever the run handed over', () => {
    const onHold = { ...working(BUILD), onHold: true };

    for (const handover of [
      ResolvedHandover.pass(StationId.of('station_2'), NOTE),
      ResolvedHandover.done(NOTE),
      ResolvedHandover.review(NOTE),
      ASKED,
    ]) {
      expect(routeAfterRun(handover, LINE, onHold)).toMatchObject({
        kind: 'ask',
        runAsked: handover === ASKED,
      });
    }
    expect(
      routeAfterRun(ResolvedHandover.done(NOTE), LINE, {
        ...onHold,
        awaitingReview: true,
      }),
    ).toEqual({ kind: 'detach', failure: null });
    expect(
      routeAfterRun(ResolvedHandover.failed(NOTE, FAILURE), LINE, {
        ...onHold,
        awaitingReview: true,
      }),
    ).toEqual({ kind: 'detach', failure: FAILURE });
  });
});
