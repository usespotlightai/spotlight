import type { ConfigChangeComment } from '@insights/application/ports/config-change-comments.port';
import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import { CommentConfigChangeOutcomes } from '@insights/application/services/comment-config-change-outcomes.service';
import {
  ConfigChangeOutcomeCommentsInMemory,
  type OutcomesAtStation,
} from '@insights/config-change-outcomes.fake-spec';
import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import {
  endedRecord,
  FIRST_CONFIG,
  SECOND_CONFIG,
  TEAM,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const START = new Date('2026-11-01T09:00:00.000Z').getTime();
const MINUTE_MS = 60 * 1000;
export const PULL_REQUEST = PullRequestUrl.of(
  'https://github.com/acme/config/pull/7',
);
export const NAMES = new Map([
  ['station_build', 'Build'],
  ['station_review', 'Review'],
]);

export const labelledRun = (
  stationId: string,
  number: number,
  fingerprint: string,
): RunRecord => {
  const startedAt = new Date(START + number * MINUTE_MS);
  const endedAt = new Date(startedAt.getTime() + 30_000);

  return endedRecord(`${stationId}_run_${number}`, {
    taskId: `${stationId}_task_${number}`,
    stationId,
    fingerprint,
    startedAt,
    endedAt,
  }).recordAction(
    PersonAction.of(
      'sent-back',
      new Date(endedAt.getTime() + MINUTE_MS),
      UserId.of('user_reviewer'),
    ),
  );
};

const NOT_REPORTED = { report: () => undefined };
const QUIET = partial<LoggerPort>({ error: () => undefined });

export interface Commenting {
  readonly comments: CommentConfigChangeOutcomes;
  readonly requests: ConfigChangeOutcomeCommentsInMemory;
  readonly posted: ConfigChangeComment[];
}

export const commentingOn = (
  station: OutcomesAtStation,
  {
    locks = station.locks,
    outcomes = station.outcomes,
    post = async (comment, posted) => void posted.push(comment),
  }: {
    readonly locks?: ConfigChangeOutcomeLocksPort;
    readonly outcomes?: ConfigChangeOutcomeRepository;
    readonly post?: (
      comment: ConfigChangeComment,
      posted: ConfigChangeComment[],
    ) => Promise<void>;
  } = {},
): Commenting => {
  const posted: ConfigChangeComment[] = [];
  const requests = new ConfigChangeOutcomeCommentsInMemory();
  const comments = new CommentConfigChangeOutcomes(
    {
      outcomes,
      requests,
      stations: {
        isDeleted: async (stationId) => !NAMES.has(stationId.value),
        nameOf: async (stationId) => NAMES.get(stationId.value) ?? null,
      },
    },
    { post: (comment) => post(comment, posted) },
    locks,
    station.clock,
    NOT_REPORTED,
    QUIET,
  );

  return { comments, requests, posted };
};

export const openedOnThePullRequest = (station: OutcomesAtStation): void => {
  for (const stationId of NAMES.keys()) {
    station.pullRequests.opened({
      configPullRequestId: `config_pr_${stationId}`,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      stationId: StationId.of(stationId),
      fingerprint: SECOND_CONFIG,
      url: PULL_REQUEST,
      openedAt: new Date(START),
    });
  }
};

export const ranUpTo = async (
  station: OutcomesAtStation,
  stationId: string,
  last: number,
): Promise<void> => {
  for (let number = 1; number <= last; number++) {
    const record = labelledRun(
      stationId,
      number,
      number === 1 ? FIRST_CONFIG : SECOND_CONFIG,
    );

    await station.records.add(record);
    await station.ended(record);
  }
};

export const concludedAt = (
  station: OutcomesAtStation,
  stationId: string,
): readonly ConfigChangeOutcomeConcluded[] =>
  station.outcomes.events.filter(
    (each): each is ConfigChangeOutcomeConcluded =>
      each instanceof ConfigChangeOutcomeConcluded &&
      each.stationId.value === stationId,
  );
