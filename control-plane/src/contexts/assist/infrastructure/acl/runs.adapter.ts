import type { AssistRunsOn } from '@assist/application/ports/assist-sessions.port';
import {
  ASSIST_OWNER,
  ASSIST_REQUESTER_KIND,
  type AssistRunEnqueueing,
  type AssistRunOrder,
  type RunsPort,
  type RunWork,
} from '@assist/application/ports/runs.port';
import { traceParentOf } from '@platform/telemetry/trace-parent';
import type { HarnessProfileShape } from '@runs/application/contracts/harness-profile.contract';
import {
  type RunPolicyContract,
  type RunRequesterContract,
  workingCopyKeyOf,
} from '@runs/application/contracts/run-order.contract';
import { TRACE_PARENT_VAR } from '@runs/application/contracts/run-spec.contract';
import type { RunSpecShape } from '@runs/application/contracts/run-spec.contract';
import type {
  HarnessChoice,
  HarnessCommandsPort,
} from '@runs/application/ports/harness-commands.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { RunArchivesPort } from '@runs/application/ports/run-archives.port';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunLeasesPort } from '@runs/application/ports/run-leases.port';
import type { RunsPort as RunQueuePort } from '@runs/application/ports/runs.port';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { StationRunsPort } from '@work/application/ports/station-runs.port';

const RUN_POLICY: RunPolicyContract = {
  holdsTurn: false,
  gated: false,
  actsBeyondItself: false,
  asks: 'recorded',
  listed: false,
  exclusive: false,
  waitsOutHolds: true,
};

// The profile as runs take it, or null when a secret it names is no secret name at all: such a profile cannot run.
const shapeOf = (
  profile: AssistRunsOn['profile'],
): HarnessProfileShape | null => {
  try {
    return {
      ...profile,
      secrets: profile.secrets.map((each) => SecretName.of(each)),
      sandboxEnv: profile.sandboxEnv.map(({ variable, secret }) => ({
        variable,
        secret: SecretName.of(secret),
      })),
    };
  } catch (error) {
    if (error instanceof DomainError) {
      return null;
    }

    throw error;
  }
};

type Launched =
  | {
      readonly outcome: 'launched';
      readonly choice: HarnessChoice;
      readonly spec: Pick<
        RunSpecShape,
        'command' | 'harnessSetup' | 'injectedSecrets' | 'sandboxEnv'
      >;
    }
  | { readonly outcome: 'no-harness' }
  | { readonly outcome: 'no-profile' };

/** After task runs, ahead of searches and trials. */
const ASSIST_PRIORITY = 0;

export class Runs implements RunsPort {
  constructor(
    private readonly runs: RunQueuePort,
    private readonly facts: RunFactsPort,
    private readonly archives: RunArchivesPort,
    private readonly leases: RunLeasesPort,
    private readonly stations: StationRunsPort,
    private readonly commands: HarnessCommandsPort,
    private readonly launch: HarnessLaunchPort,
  ) {}

  async enqueue(order: AssistRunOrder): Promise<AssistRunEnqueueing> {
    const basedOn = firstOf(await this.facts.of([order.basedOn]));

    if (!basedOn?.workspaceId.equals(order.workspaceId)) {
      return { outcome: 'base-run-elsewhere' };
    }

    const requester: RunRequesterContract = {
      owner: ASSIST_OWNER,
      kind: ASSIST_REQUESTER_KIND,
      id: order.session.value,
      token: null,
      team: basedOn.team?.value ?? null,
    };
    const trail = `${requester.kind}:${requester.id}`;
    const launched = order.runsOn
      ? this.launchedOn(order.runsOn, trail, order.run.value)
      : await this.launchedAsBase(basedOn, trail, order.run.value);

    if (launched.outcome !== 'launched') {
      return launched;
    }

    const { choice, spec } = launched;

    const archive = await this.archives.restorableFor(basedOn.runId);
    const enqueued = await this.runs.enqueue({
      runId: order.run.value,
      workspaceId: order.workspaceId.value,
      harness: choice.harness,
      priority: ASSIST_PRIORITY,
      // Place it as the base run was placed, on its own harness: the base run's working copy is restored from its archive,
      // which holds the checkout and not the harness, so any harness can judge it. What that run ran in is a digest,
      // which no runner offers, so it can't pin this.
      placement: {
        labelGroups: basedOn.placement.labelGroups,
        image: basedOn.placement.image?.value ?? null,
        workingCopies: basedOn.placement.workingCopies.toParts(),
        storeFollows: null,
      },
      spec: {
        ...spec,
        briefing: order.briefing,
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
      requester,
      policy: RUN_POLICY,
      workingCopy: {
        key: workingCopyKeyOf(ASSIST_OWNER, order.session.value),
        rejoinable: false,
        restores: 'when-continuing',
      },
      restore: nonEmpty(archive) ? { archive } : null,
      extensions: {
        assist: { purpose: order.purpose.value, files: { ...order.files } },
      },
      tags: {},
      line: null,
      refusal: null,
    });

    return enqueued.outcome === 'enqueued'
      ? {
          outcome: 'enqueued',
          on: { harness: choice.harness, model: choice.model },
        }
      : { outcome: 'refused' };
  }

  async isLeasedBy(run: RunId, runnerId: string): Promise<boolean> {
    return (await this.leases.leasedBy(run, RunnerId.of(runnerId))) !== null;
  }

  async workOf(runs: readonly RunId[]): Promise<readonly RunWork[]> {
    const worked = await this.stations.workedOn(runs.map((each) => each.value));

    return worked.map((each) => ({
      runId: RunId.of(each.runId),
      task: each.task,
      station: each.station,
    }));
  }

  async cancel(run: RunId, reason: string): Promise<void> {
    await this.runs.cancel(run, reason);
  }

  // On the harness, profile, model and effort the order names, whatever the base run ran on; never a default.
  private launchedOn(
    runsOn: AssistRunsOn,
    trail: string,
    runId: string,
  ): Launched {
    const choice: HarnessChoice = {
      harness: runsOn.harness,
      model: runsOn.model,
      effort: runsOn.effort,
    };

    if (this.commands.problemOf(choice)) {
      return { outcome: 'no-harness' };
    }

    const shape = shapeOf(runsOn.profile);

    if (!shape) {
      return { outcome: 'no-profile' };
    }

    const profile = this.launch.readyProfile(shape);
    const prepared = this.launch.preparedFor(HarnessId.of(runsOn.harness), {
      model: HarnessModel.of(runsOn.model),
      effort: Effort.of(runsOn.effort),
      profile,
    });

    if (!prepared) {
      return { outcome: 'no-harness' };
    }

    const injected = profile.injectedSecrets.map((each) => each.value);
    const sandboxEnv = profile.sandboxEnv.map(({ variable, secret }) => ({
      variable,
      secret: secret.value,
    }));

    return {
      outcome: 'launched',
      choice,
      spec: {
        command: {
          ...prepared.command,
          env: {
            ...prepared.command.env,
            [TRACE_PARENT_VAR]: traceParentOf(trail, runId),
          },
        },
        ...(prepared.setup ? { harnessSetup: prepared.setup } : {}),
        ...(injected.length > 0 ? { injectedSecrets: injected } : {}),
        ...(sandboxEnv.length > 0 ? { sandboxEnv } : {}),
      },
    };
  }

  private async launchedAsBase(
    run: RunFacts,
    trail: string,
    runId: string,
  ): Promise<Launched> {
    const choice = await this.choiceOf(run);
    const command = this.commands.commandFor(choice, trail, runId);

    return command
      ? { outcome: 'launched', choice, spec: { command } }
      : { outcome: 'no-harness' };
  }

  // On the base run's harness, with the model and effort its station chose for it.
  private async choiceOf(run: RunFacts): Promise<HarnessChoice> {
    const configured = await this.stations.harnessChoiceOf(run.runId.value);

    return configured?.harness === run.harness.value
      ? configured
      : { harness: run.harness.value, model: null, effort: null };
  }
}
