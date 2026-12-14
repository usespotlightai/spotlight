import type {
  ReplayStartDecision,
  ReplayStartHooksPort,
} from '@replays/application/ports/replay-start-hooks.port';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { PlannedStartHooks } from '@replays/application/services/planned-start-hooks.service';
import { RecordSkippedHooks } from '@replays/application/services/record-skipped-hooks.service';
import {
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { aReplay, candidateOf, later } from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { PlannedHookDocument } from '@replays/domain/value-objects/planned-hook-document.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import { SkippedHook } from '@replays/domain/value-objects/skipped-hook.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { ReplayRunStartGate } from '@replays/infrastructure/acl/replay-run-start-gate';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const NO_HOSTS = { of: async () => null };

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;

const dispatching = () =>
  new DispatchReplayRuns(
    memory.replayRepository,
    memory.candidateRepository,
    memory.searchRepository,
    suppliers.dispatch,
    NO_HOSTS,
    IDS,
    CLOCK,
    TRANSACTION,
    { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  );

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  await memory.candidateRepository.add(candidateOf('searched'));
});

describe('ReplayRunStartGate', () => {
  const UNTIL = later(10_000);
  const SKIPPED = SkippedHook.of(
    'ticket',
    'Step open calls linear.create-issue, which is not read-only.',
  );

  const gateOf = (decision: ReplayStartDecision) => {
    const asked: RunId[] = [];
    const planned: ReplayedHooks[] = [];
    const hooks: ReplayStartHooksPort = {
      before: async (run, _until, hooksPlanned) => {
        asked.push(run);
        planned.push(hooksPlanned);
        return decision;
      },
    };

    return {
      asked,
      planned,
      gate: new ReplayRunStartGate(
        new PlannedStartHooks(
          hooks,
          memory.replayRepository,
          memory.candidateRepository,
        ),
      ),
    };
  };

  const plannedWith = (hooks: ReplayedHooks): Candidate => {
    const live = candidateOf('live');

    return Candidate.plan({
      id: CandidateId.of('candidate_planned'),
      station: live.station,
      address: live.stationPath,
      block: live.block,
      fingerprint: live.fingerprint,
      hashes: live.hashes,
      scoring: live.scoring,
      at: later(0),
      changedFrom: StationChanges.none(live.fingerprint),
      ref: PlannedRef.of({ pullRequest: 7 }),
      line: null,
      hooks,
    });
  };

  const startingOf = (run: RunId, kind = 'replay') => ({
    runId: run,
    workspaceId: WorkspaceId.of('ws_1'),
    requester: {
      owner: 'replays',
      kind,
      id: kind === 'replay' ? run.value : 'search_1',
      token: kind === 'replay' ? null : '1',
      team: 'team_1',
    },
  });

  it('briefs a replay run with its hooks, and leaves the hooks it skipped to the run’s event', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = present(memory.replays.get('replay_1')?.entries[0]?.run);
    const { gate } = gateOf({
      kind: 'allowed',
      sections: [{ hook: 'ci-brief', text: 'api.spec.ts fails' }],
      skipped: [{ hook: SKIPPED.hook, because: SKIPPED.because }],
    });

    await expect(gate.mayStart(startingOf(run), UNTIL)).resolves.toEqual({
      kind: 'allowed',
      sections: [{ hook: 'ci-brief', text: 'api.spec.ts fails' }],
      skipped: [{ hook: SKIPPED.hook, because: SKIPPED.because }],
    });
    expect(
      (await memory.replayRepository.find(ReplayId.of('replay_1')))
        ?.skippedHooks,
    ).toEqual([]);
  });

  it('records the hooks a replay run skipped, and clears them when a later claim skipped none', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = present(memory.replays.get('replay_1')?.entries[0]?.run);
    const recording = new RecordSkippedHooks(
      memory.replayRepository,
      TRANSACTION,
      CLOCK,
    );

    await recording.skipped({
      runId: run.value,
      attempt: 1,
      skipped: [{ hook: SKIPPED.hook, because: SKIPPED.because }],
    });

    expect(
      (await memory.replayRepository.find(ReplayId.of('replay_1')))
        ?.skippedHooks,
    ).toEqual([SKIPPED]);

    await recording.skipped({ runId: run.value, attempt: 2, skipped: [] });

    expect(
      (await memory.replayRepository.find(ReplayId.of('replay_1')))
        ?.skippedHooks,
    ).toEqual([]);
  });

  it('keeps the hooks a later attempt skipped when an older attempt’s skips arrive after them', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = present(memory.replays.get('replay_1')?.entries[0]?.run);
    const recording = new RecordSkippedHooks(
      memory.replayRepository,
      TRANSACTION,
      CLOCK,
    );

    await recording.skipped({
      runId: run.value,
      attempt: 2,
      skipped: [{ hook: SKIPPED.hook, because: SKIPPED.because }],
    });
    await recording.skipped({ runId: run.value, attempt: 1, skipped: [] });

    expect(
      (await memory.replayRepository.find(ReplayId.of('replay_1')))
        ?.skippedHooks,
    ).toEqual([SKIPPED]);
  });

  it('hands a candidate’s runs the hooks it plans, and a baseline’s runs none, so those use the live hooks', async () => {
    const hooks = ReplayedHooks.of([
      {
        key: 'extract',
        definition: PlannedHookDocument.of('extract', {
          key: 'extract',
          on: 'run.starting',
          steps: [],
        }),
        removed: false,
      },
      { key: 'gone', definition: null, removed: true },
    ]);
    const candidate = plannedWith(hooks);
    const baseline = candidateOf('live');

    await memory.candidateRepository.add(candidate);
    await memory.candidateRepository.add(baseline);
    await memory.replayRepository.add(aReplay({ count: 1, candidate }));
    await memory.replayRepository.add(
      aReplay({
        id: 'replay_2',
        count: 1,
        candidate: baseline,
        baseline: true,
      }),
    );
    await dispatching().processDue();
    const { gate, planned } = gateOf({
      kind: 'allowed',
      sections: [],
      skipped: [],
    });

    for (const id of ['replay_1', 'replay_2']) {
      await gate.mayStart(
        startingOf(present(memory.replays.get(id)?.entries[0]?.run)),
        UNTIL,
      );
    }

    expect(planned).toEqual([hooks, ReplayedHooks.none()]);
  });

  it('denies a replay run a hook denies, and asks for no hooks on a search run', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = present(memory.replays.get('replay_1')?.entries[0]?.run);
    const { gate, asked } = gateOf({ kind: 'denied', reason: 'frozen' });

    await expect(gate.mayStart(startingOf(run), UNTIL)).resolves.toEqual({
      kind: 'denied',
      reason: 'frozen',
    });
    await expect(
      gate.mayStart(startingOf(RunId.of('search_run'), 'search'), UNTIL),
    ).resolves.toEqual({ kind: 'allowed', sections: [], skipped: null });
    expect(asked).toEqual([run]);
  });
});
