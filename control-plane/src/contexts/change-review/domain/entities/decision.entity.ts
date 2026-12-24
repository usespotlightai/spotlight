import type { DecisionDispute } from '@change-review/domain/entities/decision-dispute.entity';
import { InvalidDecisionError } from '@change-review/domain/exceptions/invalid-decision.error';
import { isOneOf } from '@change-review/domain/services/one-of';
import type { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import { FilePath } from '@change-review/domain/value-objects/file-path.vo';
import { WorkingCopyPath } from '@change-review/domain/value-objects/working-copy-path.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const DECISION_KINDS = [
  'trade-off',
  'assumption',
  'limitation',
  'rejected-approach',
  'deviation',
] as const;

export type DecisionKind = (typeof DECISION_KINDS)[number];

const MAX_TITLE = 120;
const MAX_WHY = 2_000;
const MAX_ALTERNATIVES = 5;
const MAX_ALTERNATIVE = 300;
const MAX_PATHS = 20;

export interface ProposedDecision {
  readonly kind: string;
  readonly title: string;
  readonly why: string;
  readonly alternatives: readonly string[];
  readonly paths: readonly string[];
}

export type DecisionField = 'kind' | 'title' | 'why' | 'alternatives' | 'paths';

const text = (
  raw: string,
  max: number,
  what: string,
  field: DecisionField,
): string => {
  const trimmed = raw.trim();

  if (!trimmed || trimmed.length > max) {
    throw InvalidDecisionError.at(
      field,
      `${what} must be between 1 and ${max} characters`,
    );
  }

  return trimmed;
};

const secondOf = (at: Date): number => Math.floor(at.getTime() / 1000);

const distinct = <T>(values: readonly T[]): T[] => [...new Set(values)];

export class Decision {
  private constructor(
    readonly id: DecisionId,
    readonly kind: DecisionKind,
    readonly title: string,
    readonly why: string,
    readonly alternatives: readonly string[],
    readonly paths: readonly FilePath[],
    /** The run whose agent recorded it. */
    readonly recordedIn: RunId,
    /**
     * Steps of the journal of `recordedIn` that reason it. Only decisions drafted from a run's journal, before agents
     * recorded their own, cite any; an agent's own decision cites none.
     */
    readonly journalSteps: readonly number[],
    readonly disputes: readonly DecisionDispute[],
    /** When a run last recorded it, which can be a later run than `recordedIn`. Null for one recorded before Spotlight kept that. */
    readonly recordedAt: Date | null,
    /** The pull requests its task had when the last one it is about closed unmerged. None while it stands. */
    readonly withdrawnWith: readonly PullRequestUrl[],
  ) {}

  /** A decision the agent of `recordedIn` recorded itself. */
  static of(
    id: DecisionId,
    recordedIn: RunId,
    proposed: ProposedDecision,
    at: Date,
  ): Decision {
    if (!isOneOf(DECISION_KINDS, proposed.kind)) {
      throw InvalidDecisionError.at(
        'kind',
        `kind must be one of ${DECISION_KINDS.join(', ')}, not ${proposed.kind}`,
      );
    }

    const alternatives = proposed.alternatives.map((each) =>
      text(each, MAX_ALTERNATIVE, 'alternative', 'alternatives'),
    );

    if (alternatives.length > MAX_ALTERNATIVES) {
      throw InvalidDecisionError.at(
        'alternatives',
        `can weigh at most ${MAX_ALTERNATIVES} alternatives`,
      );
    }

    const paths = distinct(
      proposed.paths
        .filter((each) => each.trim())
        .map((each) => FilePath.of(each).value),
    ).map(FilePath.of);

    if (paths.length === 0 || paths.length > MAX_PATHS) {
      throw InvalidDecisionError.at(
        'paths',
        `must name between 1 and ${MAX_PATHS} changed files`,
      );
    }

    return new Decision(
      id,
      proposed.kind,
      text(proposed.title, MAX_TITLE, 'title', 'title'),
      text(proposed.why, MAX_WHY, 'reason', 'why'),
      alternatives,
      paths,
      recordedIn,
      [],
      [],
      at,
      [],
    );
  }

  static rehydrate(input: {
    id: DecisionId;
    kind: DecisionKind;
    title: string;
    why: string;
    alternatives: readonly string[];
    paths: readonly FilePath[];
    recordedIn: RunId;
    journalSteps: readonly number[];
    disputes: readonly DecisionDispute[];
    recordedAt: Date | null;
    withdrawnWith: readonly PullRequestUrl[];
  }): Decision {
    const decision = new Decision(
      input.id,
      input.kind,
      input.title,
      input.why,
      input.alternatives,
      input.paths,
      input.recordedIn,
      input.journalSteps,
      input.disputes,
      input.recordedAt,
      input.withdrawnWith,
    );

    if (input.disputes.some((each) => !decision.covers(each.path))) {
      throw new InconsistentStateError(
        'decision',
        'has a dispute about a file it does not cover',
      );
    }

    return decision;
  }

  equals(other: Decision): boolean {
    return this.id.equals(other.id);
  }

  /** Whether it records the same choice, so that recording it again keeps one. */
  sameAs(other: Decision): boolean {
    return (
      this.kind === other.kind &&
      this.title === other.title &&
      this.why === other.why &&
      this.paths.length === other.paths.length &&
      this.paths.every((each) => other.covers(each))
    );
  }

  covers(path: FilePath): boolean {
    return this.paths.some((each) => each.equals(path));
  }

  isWithin(repository: Repository): boolean {
    return this.paths.some((each) =>
      WorkingCopyPath.of(each.value).isWithin(repository),
    );
  }

  dispute(dispute: DecisionDispute): Decision {
    if (!this.covers(dispute.path)) {
      throw new InvalidDecisionError(
        `can only be disputed on a file it covers, not ${dispute.path.value}`,
      );
    }

    return this.with({ disputes: [...this.disputes, dispute] });
  }

  get withdrawn(): boolean {
    return this.withdrawnWith.length > 0;
  }

  withdraw(pullRequests: readonly PullRequestUrl[]): Decision {
    if (pullRequests.length === 0) {
      throw new InvalidDecisionError(
        'can only be withdrawn with a pull request',
      );
    }

    return this.with({ withdrawnWith: pullRequests });
  }

  restore(): Decision {
    return this.withdrawn ? this.with({ withdrawnWith: [] }) : this;
  }

  /** The same choice, recorded by a run once more. It stands again if it was withdrawn. */
  recordedAgain(again: Decision): Decision {
    const later =
      again.recordedAt !== null &&
      (this.recordedAt === null ||
        again.recordedAt.getTime() > this.recordedAt.getTime());

    return later
      ? this.restore().with({ recordedAt: again.recordedAt })
      : this.restore();
  }

  // A pull request that closed before it was last recorded never carried it. GitHub tells a close in whole seconds, so one in the same second counts as after it: the decision goes with that pull request.
  isNewerThan(closedAt: Date | null): boolean {
    return (
      closedAt !== null &&
      this.recordedAt !== null &&
      secondOf(this.recordedAt) > secondOf(closedAt)
    );
  }

  isAbout(pullRequest: PullRequestUrl): boolean {
    return (
      pullRequest.repository !== null && this.isWithin(pullRequest.repository)
    );
  }

  private with(change: {
    readonly disputes?: readonly DecisionDispute[];
    readonly recordedAt?: Date | null;
    readonly withdrawnWith?: readonly PullRequestUrl[];
  }): Decision {
    return new Decision(
      this.id,
      this.kind,
      this.title,
      this.why,
      this.alternatives,
      this.paths,
      this.recordedIn,
      this.journalSteps,
      change.disputes ?? this.disputes,
      change.recordedAt ?? this.recordedAt,
      change.withdrawnWith ?? this.withdrawnWith,
    );
  }
}
