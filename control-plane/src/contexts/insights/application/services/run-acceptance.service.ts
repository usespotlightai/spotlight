import type {
  RunAcceptancePort,
  RunDisposition,
} from '@insights/application/ports/run-acceptance.port';
import type { StationFactsPort } from '@insights/application/ports/station-facts.port';
import type { RunFactsMaintenance } from '@insights/application/services/project-run-facts.service';
import { distinct } from '@shared-kernel/domain/distinct';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class RunAcceptance implements RunAcceptancePort {
  constructor(
    private readonly facts: StationFactsPort,
    private readonly projection: Pick<
      RunFactsMaintenance,
      'projectUnsettledAmong'
    >,
  ) {}

  async acceptedRuns(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (runIds.length === 0) {
      return new Map();
    }

    const runs = await this.facts.ofRuns(
      [...new Set(runIds)].map((each) => RunId.of(each)),
    );
    const tasks = distinct(runs.map((each) => each.taskId));

    // A fact stored before its send-back's cause or correction last changed is projected first, as for cameBack.
    await this.projection.projectUnsettledAmong(
      (await this.facts.ofTasks(tasks)).map((each) => each.runId),
    );
    const accepted = (await this.facts.ofTasks(tasks))
      .filter((each) => each.workKept)
      .sort(
        (one, other) => other.end.endedAt.getTime() - one.end.endedAt.getTime(),
      );

    return new Map(
      runs.flatMap((run) => {
        const latest = accepted.find(
          (each) =>
            each.taskId.equals(run.taskId) &&
            each.end.location.stationId.equals(run.end.location.stationId),
        );

        return latest ? [[run.runId.value, latest.runId.value] as const] : [];
      }),
    );
  }

  async dispositions(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, RunDisposition>> {
    if (runIds.length === 0) {
      return new Map();
    }

    const facts = await this.facts.ofRuns(
      [...new Set(runIds)].map((each) => RunId.of(each)),
    );

    return new Map(
      facts.map((fact) => [fact.runId.value, fact.disposition] as const),
    );
  }

  async cameBack(runIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (runIds.length === 0) {
      return new Set();
    }

    const runs = [...new Set(runIds)].map((each) => RunId.of(each));

    // A fact stored before it kept the send-back's cause, or before that cause last changed, is projected first.
    await this.projection.projectUnsettledAmong(runs);
    const facts = await this.facts.ofRuns(runs);

    return new Set(
      facts
        .filter((fact) => fact.stationOutcome === 'came-back')
        .map((fact) => fact.runId.value),
    );
  }

  async runNumbers(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    if (runIds.length === 0) {
      return new Map();
    }

    const facts = await this.facts.ofRuns(
      [...new Set(runIds)].map((each) => RunId.of(each)),
    );

    return new Map(
      facts.map((fact) => [fact.runId.value, fact.end.runNumber] as const),
    );
  }

  async laterRuns(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    if (runIds.length === 0) {
      return new Map();
    }

    const runs = await this.facts.ofRuns(
      [...new Set(runIds)].map((each) => RunId.of(each)),
    );
    const tasks = await this.facts.ofTasks(
      distinct(runs.map((each) => each.taskId)),
    );

    return new Map(
      runs.map((run) => [
        run.runId.value,
        tasks
          .filter((each) => each.laterAtItsStationThan(run))
          .map((each) => each.runId.value),
      ]),
    );
  }
}
