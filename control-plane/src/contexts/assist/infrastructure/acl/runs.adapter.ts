import {
  ASSIST_OWNER,
  ASSIST_REQUESTER_KIND,
  type AssistRunEnqueueing,
  type AssistRunOrder,
  type RunsPort,
  type RunWork,
} from '@assist/application/ports/runs.port';
import {
  type RunPolicyContract,
  type RunRequesterContract,
  workingCopyKeyOf,
} from '@runs/application/contracts/run-order.contract';
import type {
  HarnessChoice,
  HarnessCommandsPort,
} from '@runs/application/ports/harness-commands.port';
import type { RunArchivesPort } from '@runs/application/ports/run-archives.port';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunLeasesPort } from '@runs/application/ports/run-leases.port';
import type { RunsPort as RunQueuePort } from '@runs/application/ports/runs.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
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
    const choice = await this.choiceOf(basedOn, order.models);
    const command = this.commands.commandFor(
      choice,
      `${requester.kind}:${requester.id}`,
      order.run.value,
    );

    if (!command) {
      return { outcome: 'no-harness' };
    }

    const archive = await this.archives.restorableFor(basedOn.runId);
    const enqueued = await this.runs.enqueue({
      runId: order.run.value,
      workspaceId: order.workspaceId.value,
      harness: basedOn.harness.value,
      priority: ASSIST_PRIORITY,
      // Place it as the base run was placed. What that run ran in is a digest, which no runner offers, so it can't pin this.
      placement: {
        labelGroups: basedOn.placement.labelGroups,
        image: basedOn.placement.image?.value ?? null,
        workingCopies: basedOn.placement.workingCopies.toParts(),
        storeFollows: null,
      },
      spec: {
        command,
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

  // On the base run's harness: with the order's model and effort for it where the order names them, else the base run's.
  private async choiceOf(
    run: RunFacts,
    models: AssistRunOrder['models'],
  ): Promise<HarnessChoice> {
    if (models !== null) {
      const pinned = Object.entries(models).find(
        ([harness]) => harness === run.harness.value,
      )?.[1];

      return {
        harness: run.harness.value,
        model: pinned?.model ?? null,
        effort: pinned?.effort ?? null,
      };
    }

    const configured = await this.stations.harnessChoiceOf(run.runId.value);

    return configured?.harness === run.harness.value
      ? configured
      : { harness: run.harness.value, model: null, effort: null };
  }
}
