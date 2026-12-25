import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import { JudgeProposalExistsError } from '@replays/domain/exceptions/judge-proposal-exists.error';
import { JudgeProposalVersionConflictError } from '@replays/domain/exceptions/judge-proposal-version-conflict.error';
import { aLooserJudge, held } from '@replays/domain/judge-proposals.fake-spec';
import { STATION as STATION_REF } from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { DrizzleJudgeChanges } from '@replays/infrastructure/persistence/drizzle/readers/judge-changes.reader';
import { DrizzleJudgeProposalRepository } from '@replays/infrastructure/persistence/drizzle/repositories/judge-proposal.repository';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const AT = new Date('2026-12-19T09:00:00.000Z');
const STATION = StationId.of('station_1');
const LOOSER =
  'The note says how the team will know when it fails, where the task asks for it.';

const draftOf = (id: string, evidence: string, at = AT): JudgeProposal =>
  JudgeProposal.draft({
    id: JudgeProposalId.of(id),
    station: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: STATION,
    },
    stationKey: 'implementation',
    setId: ReplaySetId.of('set_1'),
    replayId: ReplayId.of('replay_1'),
    seedCandidateId: CandidateId.of('candidate_1'),
    fingerprint: StationFingerprint.of('a'.repeat(64)),
    rubricVersion: null,
    evidence,
    claims: [
      'Does the task.',
      'The note says how the team will know when it fails.',
    ],
    passThreshold: 1,
    mustHold: ['Does the task.'],
    added: [],
    loosened: [
      {
        claim: 'The note says how the team will know when it fails.',
        rewrite: LOOSER,
        failed: 6,
        reasons: ['The task fixes a typo; nothing to monitor.'],
      },
    ],
    before: figuresOf({
      runs: 12,
      succeeded: 6,
      uncorrectedTasks: 6,
      pairedTasks: 12,
      discordantTasks: 0,
    }),
    pullRequestId: ConfigPullRequestId.of(`pr_${id}`),
    currency: 'USD',
    at,
  });

describe('DrizzleJudgeProposalRepository with drafts (e2e, R11-P2-93, R11-P2-97)', () => {
  let database: TestDatabase;
  let proposals: DrizzleJudgeProposalRepository;

  beforeAll(async () => {
    database = await openDatabase('judge_proposal_drafts');
    proposals = new DrizzleJudgeProposalRepository(
      new DrizzleContext(database.db),
    );
  });

  afterAll(async () => {
    await database.close();
  });

  it('reads a draft back as a draft, with its loosened claim, among the takes of its evidence', async () => {
    await proposals.add(draftOf('proposal_1', 'evidence_1'));
    await proposals.add(
      draftOf('proposal_2', 'evidence_1#1', new Date('2026-12-19T10:00:00Z')),
    );
    await proposals.add(draftOf('proposal_3', 'evidence_2'));

    const read = present(
      await proposals.find(JudgeProposalId.of('proposal_1')),
    );
    const takes = await proposals.drafts(STATION, 'evidence_1');

    expect(read.origin).toBe('draft');
    expect(read.isDraft).toBe(true);
    expect(read.loosened).toEqual([
      {
        claim: 'The note says how the team will know when it fails.',
        rewrite: LOOSER,
        failed: 6,
        reasons: ['The task fixes a typo; nothing to monitor.'],
      },
    ]);
    expect(read.proposedClaims).toEqual(['Does the task.', LOOSER]);
    expect(takes.map((each) => each.id.value)).toEqual([
      'proposal_1',
      'proposal_2',
    ]);
  });

  it('refuses a second proposal from the same evidence with a domain error', async () => {
    await expect(
      proposals.add(draftOf('proposal_4', 'evidence_2')),
    ).rejects.toThrow(JudgeProposalExistsError);
  });

  it('counts no draft among the proofs started each day', async () => {
    expect(
      await proposals.startedAtSince(STATION, new Date('2026-12-19T00:00:00Z')),
    ).toBe(0);
  });

  it('lists a merged draft in Insights as unproven, with no reading', async () => {
    await database.db.insert(schema.configPullRequest).values({
      id: 'pr_proposal_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      judgeProposalId: 'proposal_1',
      lineId: 'line_1',
      stationId: STATION.value,
      stationKey: 'implementation',
      candidateName: 'judge-claims-proposal',
      branch: 'spotlight/judge-claims-proposal',
      state: 'merged',
      open: false,
      url: 'https://github.com/acme/lines/pull/7',
      retries: 0,
      mergedAt: AT,
      appliedAt: new Date('2026-12-19T11:00:00Z'),
      createdAt: AT,
      updatedAt: AT,
    });

    const changes = await new DrizzleJudgeChanges(
      new DrizzleContext(database.db),
      CalibrationStandard.of({}),
    ).appliedIn({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      from: new Date('2026-12-19T00:00:00Z'),
      to: new Date('2026-12-20T00:00:00Z'),
    });

    expect(changes).toEqual([
      expect.objectContaining({
        stationId: STATION.value,
        pullRequest: 'https://github.com/acme/lines/pull/7',
        proven: false,
        readings: [],
      }),
    ]);
  });
});

describe('DrizzleJudgeProposalRepository with proposals declined as no better (e2e, R11-P3-17)', () => {
  let database: TestDatabase;
  let proposals: DrizzleJudgeProposalRepository;
  const BEFORE = figuresOf({
    runs: 8,
    succeeded: 4,
    uncorrectedTasks: 8,
    pairedTasks: 8,
    discordantTasks: 0,
    sentBackRuns: 25,
    sentBackSucceeded: 17,
    sentBackTasks: 13,
  });

  const startedOf = (id: string, replay: string): JudgeProposal =>
    JudgeProposal.start({
      id: JudgeProposalId.of(id),
      station: {
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        lineId: LineId.of('line_1'),
        stationId: STATION,
      },
      stationKey: 'implementation',
      setId: ReplaySetId.of('set_1'),
      replayId: ReplayId.of(replay),
      seedCandidateId: CandidateId.of('candidate_1'),
      fingerprint: StationFingerprint.of('a'.repeat(64)),
      rubricVersion: null,
      evidence: id,
      claims: ['Does the task.'],
      passThreshold: 1,
      mustHold: [],
      hardened: [],
      added: [
        {
          claim: 'The change adds a CHANGELOG.md entry.',
          themes: [],
          mustHold: true,
        },
      ],
      removed: [],
      tightened: [],
      kept: [],
      toMark: [],
      estimate: Money.of(3.75, 'USD'),
      before: BEFORE,
      createdAt: AT,
    });

  const concluded = async (
    id: string,
    replay: string,
    reason: 'no-better' | 'unjudged',
    at: Date,
  ): Promise<void> => {
    const started = startedOf(id, replay);

    await proposals.add(started);
    await proposals.save(started.declinedAs(reason, null, at));
  };

  beforeAll(async () => {
    database = await openDatabase('judge_proposal_no_better');
    proposals = new DrizzleJudgeProposalRepository(
      new DrizzleContext(database.db),
    );
  });

  afterAll(async () => {
    await database.close();
  });

  it('lists the no-better declines on a replay, newest first, and none on another replay or declined for another reason', async () => {
    await concluded('proposal_old', 'replay_1', 'no-better', AT);
    await concluded(
      'proposal_new',
      'replay_1',
      'no-better',
      new Date('2026-12-19T10:00:00Z'),
    );
    await concluded(
      'proposal_unjudged',
      'replay_1',
      'unjudged',
      new Date('2026-12-19T11:00:00Z'),
    );
    await concluded(
      'proposal_older_replay',
      'replay_0',
      'no-better',
      new Date('2026-12-19T12:00:00Z'),
    );
    await proposals.add(startedOf('proposal_proving', 'replay_1'));

    const read = await proposals.noBetterOn(STATION, ReplayId.of('replay_1'));

    expect(read.map((each) => each.id.value)).toEqual([
      'proposal_new',
      'proposal_old',
    ]);
    expect(read[0]?.declined).toBe('no-better');
  });
});

describe('DrizzleJudgeProposalRepository with held proposals (e2e, R11-P3-20)', () => {
  let database: TestDatabase;
  let context: DrizzleContext;
  let proposals: DrizzleJudgeProposalRepository;
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 19, hour));
  const heldIds = async () =>
    (await proposals.allHeldAt(STATION_REF.stationId)).map(
      (each) => each.id.value,
    );

  beforeAll(async () => {
    database = await openDatabase('judge_proposal_held');
    context = new DrizzleContext(database.db);
    proposals = new DrizzleJudgeProposalRepository(context);
  });

  afterAll(async () => {
    await database.close();
  });

  it('makes the next proof at a station wait until the hold before it is stored, and then reads that hold', async () => {
    const first = aLooserJudge('first', at(9));

    await proposals.add(first);

    const order: string[] = [];
    // Another server, on a connection of its own.
    const elsewhere = new DrizzleJudgeProposalRepository(
      new DrizzleContext(database.db),
    );
    let second: Promise<readonly JudgeProposal[]> = Promise.resolve([]);

    await context.inTransaction(async () => {
      await proposals.save(held(first, at(10)));

      second = elsewhere.add(aLooserJudge('second', at(11))).then(() => {
        order.push('the next proof starts');
        return elsewhere.allHeldAt(STATION_REF.stationId);
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      order.push('the hold is stored');
    });

    expect((await second).map((each) => each.id.value)).toEqual(['first']);
    expect(order).toEqual(['the hold is stored', 'the next proof starts']);
  });

  it('lists every proposal held at a station, newest first, and gives the newest', async () => {
    const next = await proposals.provingAt(STATION_REF.stationId);

    await proposals.save(held(present(next), at(12)));

    expect(await heldIds()).toEqual(['second', 'first']);
    expect((await proposals.heldAt(STATION_REF.stationId))?.id.value).toBe(
      'second',
    );
  });

  it('stores the rest of a transaction when a person sent one of its proposals first', async () => {
    const third = aLooserJudge('third', at(13));

    await proposals.add(third);

    const stale = present(await proposals.heldAt(STATION_REF.stationId));

    await proposals.save(
      stale.sentByAPerson(ConfigPullRequestId.of('pr_second'), at(14)),
    );
    await context.inTransaction(async () => {
      const newer = held(third, at(14));

      await proposals.save(newer);
      await expect(
        proposals.save(stale.supersededBy(newer, at(14))),
      ).rejects.toThrow(JudgeProposalVersionConflictError);
    });

    expect(await heldIds()).toEqual(['third', 'first']);
    expect(
      (await proposals.ofTeam(STATION_REF.teamId)).map((each) => each.id.value),
    ).toEqual(['third', 'second', 'first']);
  });
});
