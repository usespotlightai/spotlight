import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { EndedTurn } from '@agents/domain/value-objects/ended-turn.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { DrizzleRoutineWakeUps } from '@agents/infrastructure/persistence/drizzle/readers/routine-wake-ups.reader';
import { DrizzleWakeUps } from '@agents/infrastructure/persistence/drizzle/repositories/wake-up.repository';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const minute = (at: number) => new Date(Date.UTC(2027, 0, 4, 12, at));

const juno = {
  id: AgentId.of('juno'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
};

const turnOf = (routine: string, turn: number) =>
  WakeUpCause.of({
    kind: 'routine',
    key: `routine:${routine}:${turn}`,
    subject: 'Look',
    instruction: 'Look.',
    routine: RoutineId.of(routine),
  });

let database: TestDatabase;
let wakeUps: DrizzleWakeUps;
let reader: DrizzleRoutineWakeUps;

const asked = (id: string, at: number, ...causes: WakeUpCause[]): WakeUp =>
  causes.slice(1).reduce(
    (wakeUp, cause) => wakeUp.join(cause, minute(at)),
    WakeUp.request({
      id: WakeUpId.of(id),
      agent: juno,
      place: WakeUpPlace.main,
      cause: causes[0],
      at: minute(at),
    }),
  );

const over = (wakeUp: WakeUp, at: number, outcome: 'failed' | 'spoke') =>
  wakeUp
    .admit(0, minute(at))
    .start(RunId.of(`run_${wakeUp.id.value}`), minute(at))
    .end(outcome, minute(at));

const after = async (last: string | null, agent = 'juno') =>
  EndedTurn.upToOpen(
    await reader.after(
      { agentId: AgentId.of(agent), routineId: RoutineId.of('nightly') },
      last === null ? null : WakeUpId.of(last),
    ),
  ).map(({ wakeUp, result }) => `${wakeUp.value} ${result}`);

beforeAll(async () => {
  database = await openDatabase('agent_routine_wake_ups');
  const context = new DrizzleContext(database.db);

  wakeUps = new DrizzleWakeUps(context, { dispatch: async () => {} });
  reader = new DrizzleRoutineWakeUps(context);

  // Stored in another order than they were asked for, and ended in another one than their ids.
  for (const each of [
    over(asked('b', 3, turnOf('nightly', 3)), 30, 'spoke'),
    over(
      asked('z', 1, turnOf('nightly', 1), turnOf('nightly', 2)),
      10,
      'failed',
    ),
    over(asked('c', 2, turnOf('hourly', 1)), 11, 'failed'),
    asked('a', 3, turnOf('hourly', 2), turnOf('nightly', 4))
      .admit(0, minute(31))
      .lapse({ began: false, at: minute(32) }),
    asked('d', 4, turnOf('nightly', 5)),
  ]) {
    await wakeUps.save(each);
  }
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('The wake-ups of a routine (e2e)', () => {
  it('are those that it asked for, once each, in the order in which it asked', async () => {
    expect(await after(null)).toEqual(['z failed', 'a failed', 'b spoke']);
    expect(await after(null, 'ada')).toEqual([]);
  });

  it('are only those after the last one, also when two were asked for at once', async () => {
    expect(await after('z')).toEqual(['a failed', 'b spoke']);
    expect(await after('a')).toEqual(['b spoke']);
    expect(await after('b')).toEqual([]);
  });
});
