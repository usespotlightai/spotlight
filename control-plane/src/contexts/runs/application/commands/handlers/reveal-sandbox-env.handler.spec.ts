import type { RunnersPort } from '@runners/application/ports/runners.port';
import { RevealSandboxEnvHandler } from '@runs/application/commands/handlers/reveal-sandbox-env.handler';
import { RevealSandboxEnvCommand } from '@runs/application/commands/runner.commands';
import type { ReviewWorkPort } from '@runs/application/ports/review-work.port';
import { ClaimsTaken } from '@runs/application/services/claims-taken.service';
import { aLeasedRun } from '@runs/application/services/working-copy-archives.fake-spec';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { Credential } from '@secrets/application/contracts/credential.contract';
import type { SandboxEnvReveal } from '@secrets/application/contracts/sandbox-env.contract';
import type { RunGrantsPort } from '@secrets/application/ports/run-grants.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const KEY = {
  variable: 'GITHUB_APP_PRIVATE_KEY',
  secret: 'DEV_GITHUB_APP_KEY',
};

const setUp = (
  run: Run = aLeasedRun({ sandboxEnv: [KEY] }),
  over: {
    claimant?: boolean;
    withdrawnDuringReveal?: boolean;
    mayUseSecrets?: boolean;
    duringReveal?: (stored: Map<string, Run>) => void;
  } = {},
) => {
  const asked: SandboxEnvReveal[] = [];
  const released: string[] = [];
  const clock = { now: () => new Date(), sleep: async () => {} };
  const stored = new Map<string, Run>([[run.id.value, run]]);
  const runs = partial<RunRepository>({
    findById: async (id: { value: string }) => stored.get(id.value) ?? null,
    save: async (saved: Run) => void stored.set(saved.id.value, saved),
  });

  return {
    asked,
    stored,
    released,
    reveal: new RevealSandboxEnvHandler(
      runs,
      {
        registeredClaimantOf: async () => null,
        mayUseSecrets: async () =>
          (over.mayUseSecrets ?? true) &&
          !(over.withdrawnDuringReveal === true && asked.length > 0),
        claimantOf: async () =>
          over.claimant === false
            ? null
            : {
                workspaceId: WorkspaceId.of('ws_1'),
                harnesses: [],
                offer: RunnerOffer.none(),
                claims: 'nothing' as const,
                source: null,
              },
      },
      {
        reveal: async (request) => {
          asked.push(request);
          over.duringReveal?.(stored);
          return {
            variables: request.sandboxEnv.map((each) => ({
              name: each.variable,
              value: Credential.of('key-value'),
            })),
            denied: [],
          };
        },
      },
      new ClaimsTaken(
        runs,
        partial<ReviewWorkPort>({}),
        partial<RunnersPort>({
          release: async (id) => void released.push(id.value),
        }),
        clock,
        partial<LoggerPort>({ info: () => {} }),
        partial<RunGrantsPort>({ handedBack: async () => {} }),
        { inTransaction: (work) => work() },
      ),
      clock,
    ),
  };
};

describe('RevealSandboxEnvHandler', () => {
  it('gives the runner that holds the attempt the values its spec names', async () => {
    const { reveal, asked } = setUp();

    const revealed = await reveal.execute(
      new RevealSandboxEnvCommand('run_1', 'runner_1', 1),
    );

    expect(asked).toEqual([
      { workspaceId: 'ws_1', runId: 'run_1', sandboxEnv: [KEY] },
    ]);
    expect(
      revealed.variables.map((each) => [each.name, each.value.revealed()]),
    ).toEqual([['GITHUB_APP_PRIVATE_KEY', 'key-value']]);
  });

  it('asks for no value when the spec puts no secret in the sandbox', async () => {
    const { reveal, asked } = setUp(aLeasedRun());

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).resolves.toEqual({ variables: [], denied: [] });
    expect(asked).toEqual([]);
  });

  it('gives no value to a runner of a pool that may not take runs with secrets, and puts the run back in the queue on the same attempt', async () => {
    const { reveal, asked, stored, released } = setUp(undefined, {
      mayUseSecrets: false,
    });

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).rejects.toMatchObject({
      kind: 'conflict',
      message:
        'Run run_1 uses secrets, and the operator does not let the platform pool use secrets now. The run waits in the queue again, so this runner does nothing more for it.',
    });

    const run = stored.get('run_1');

    expect(asked).toEqual([]);
    expect(released).toEqual(['runner_1']);
    expect(run?.state).toBe('queued');
    expect(run?.reservation).toBeNull();
    expect(run?.attempt.number).toBe(1);
  });

  it('gives no value where the operator takes the permission away while the values are read, and puts the run back in the queue', async () => {
    const { reveal, asked, stored, released } = setUp(undefined, {
      withdrawnDuringReveal: true,
    });

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).rejects.toMatchObject({
      kind: 'conflict',
      message: expect.stringContaining(
        'the operator does not let the platform pool use secrets now',
      ) as unknown,
    });

    expect(asked).toHaveLength(1);
    expect(released).toEqual(['runner_1']);
    expect(stored.get('run_1')?.state).toBe('queued');
    expect(stored.get('run_1')?.attempt.number).toBe(1);
  });

  it('ends a run that a person stopped instead of putting it back in the queue', async () => {
    const { reveal, stored } = setUp(
      aLeasedRun({ sandboxEnv: [KEY] }).requestStop(new Date()),
      { mayUseSecrets: false },
    );

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(stored.get('run_1')?.hasEnded).toBe(true);
  });

  it('asks for no permission when the spec puts no secret in the sandbox', async () => {
    const { reveal, stored } = setUp(aLeasedRun(), { mayUseSecrets: false });

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).resolves.toEqual({ variables: [], denied: [] });
    expect(stored.get('run_1')?.state).toBe('claimed');
  });

  it('refuses another runner, or an attempt the run is no longer on', async () => {
    const { reveal, asked } = setUp();

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_2', 1)),
    ).rejects.toMatchObject({
      kind: 'conflict',
      message:
        'Run run_1 is no longer on attempt 1 for this runner, so nothing more is done for that attempt',
    });
    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 2)),
    ).rejects.toMatchObject({
      kind: 'conflict',
      message:
        'Run run_1 is no longer on attempt 2 for this runner, so nothing more is done for that attempt',
    });
    expect(asked).toEqual([]);
  });

  it('refuses a runner it does not know, and asks for no value', async () => {
    const { reveal, asked } = setUp(undefined, { claimant: false });

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).rejects.toMatchObject({
      kind: 'not-found',
      message: 'Runner runner_1 not found.',
    });
    expect(asked).toEqual([]);
  });

  it('gives no value where the run moves to another runner while the values are read', async () => {
    const { reveal } = setUp(undefined, {
      duringReveal: (stored) =>
        stored.set(
          'run_1',
          aLeasedRun({ runner: 'runner_2', sandboxEnv: [KEY] }),
        ),
    });

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).rejects.toMatchObject({
      kind: 'conflict',
      message:
        'Run run_1 is no longer on attempt 1 for this runner, so nothing more is done for that attempt',
    });
  });

  it('gives no value where the run is gone once the values are read', async () => {
    const { reveal } = setUp(undefined, {
      duringReveal: (stored) => stored.delete('run_1'),
    });

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_1', 'runner_1', 1)),
    ).rejects.toMatchObject({
      kind: 'not-found',
      message: 'Run run_1 not found.',
    });
  });

  it('refuses a run it does not know', async () => {
    const { reveal } = setUp();

    await expect(
      reveal.execute(new RevealSandboxEnvCommand('run_9', 'runner_1', 1)),
    ).rejects.toMatchObject({
      kind: 'not-found',
      message: 'Run run_9 not found.',
    });
  });
});
