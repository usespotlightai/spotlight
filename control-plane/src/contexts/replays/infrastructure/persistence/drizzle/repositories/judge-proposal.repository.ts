import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  JudgeProposal,
  type ProposalMark,
  type ThemeRef,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import { JudgeProposalExistsError } from '@replays/domain/exceptions/judge-proposal-exists.error';
import { JudgeProposalVersionConflictError } from '@replays/domain/exceptions/judge-proposal-version-conflict.error';
import type {
  JudgeProposalRepository,
  JudgeProposalSpend,
  JudgeProposalSpendRepository,
} from '@replays/domain/repositories/judge-proposal.repository';
import type { SelfAgreementReading } from '@replays/domain/services/judge-self-agreement';
import {
  type CalibrationFigures,
  figuresOf,
} from '@replays/domain/services/replay-calibration';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type {
  StoredCalibrationFigures,
  StoredProposalMark,
  StoredSelfAgreement,
  StoredThemeRef,
} from '@replays/infrastructure/persistence/drizzle/schemas/judge-proposal.stored';
import {
  judgeProposal,
  judgeProposalSpend,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  like,
  or,
  sql,
} from 'drizzle-orm';

// One proposal a station makes from each evidence.
const EVIDENCE_AT_STATION = 'judge_proposal_evidence_idx';

type ProposalRow = typeof judgeProposal.$inferSelect;

const themeOf = (stored: StoredThemeRef): ThemeRef => ({ ...stored });

const markOf = (stored: StoredProposalMark): ProposalMark => {
  const at = {
    run: stored.run,
    position: stored.position,
    mark: stored.mark ?? 0,
  } as const;

  return stored.state === 'marked'
    ? {
        ...at,
        state: 'marked',
        marks: {
          results: [...stored.results],
          inapplicable: [...stored.inapplicable],
        },
      }
    : { ...at, state: stored.state };
};

const storedMarkOf = (mark: ProposalMark): StoredProposalMark => {
  const at = {
    run: mark.run,
    position: mark.position,
    ...(mark.mark === 1 ? { mark: 1 as const } : {}),
  };

  return mark.state === 'marked'
    ? {
        ...at,
        state: 'marked',
        results: mark.marks.results,
        inapplicable: mark.marks.inapplicable,
      }
    : { ...at, state: mark.state };
};

const agreementOf = (
  stored: StoredSelfAgreement | null | undefined,
): SelfAgreementReading | null =>
  stored
    ? {
        before: { ...stored.before },
        after: { ...stored.after },
        flips: { ...stored.flips },
      }
    : null;

const storedAgreementOf = (
  agreement: SelfAgreementReading,
): StoredSelfAgreement => ({
  before: { ...agreement.before },
  after: { ...agreement.after },
  flips: { ...agreement.flips },
});

const storedFiguresOf = (
  figures: CalibrationFigures,
): StoredCalibrationFigures => ({
  runs: figures.runs,
  succeeded: figures.succeeded,
  pairedTasks: figures.pairedTasks,
  discordantTasks: figures.discordantTasks,
  distinctPairedTasks: figures.distinctPairedTasks,
  uncorrectedTasks: figures.uncorrectedTasks,
  sentBackRuns: figures.sentBackRuns,
  sentBackSucceeded: figures.sentBackSucceeded,
  sentBackTasks: figures.sentBackTasks,
  sentBackMeasure: figures.sentBackMeasure,
  missedClaims: figures.missedClaims,
  referenceMisses: figures.referenceMisses,
  unreachedRuns: figures.unreachedRuns,
  conflictOnlyRuns: figures.conflictOnlyRuns,
  unattributedRuns: figures.unattributedRuns,
});

const toProposal = (row: ProposalRow): JudgeProposal =>
  JudgeProposal.rehydrate({
    id: JudgeProposalId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    stationKey: row.stationKey,
    setId: ReplaySetId.of(row.setId),
    replayId: ReplayId.of(row.replayId),
    seedCandidateId: CandidateId.of(row.seedCandidateId),
    fingerprint: StationFingerprint.of(row.fingerprint),
    rubricVersion: RubricVersion.optional(row.rubricVersion),
    origin: row.origin,
    evidence: row.evidence,
    claims: [...row.claims],
    passThreshold: row.passThreshold,
    mustHold: [...row.mustHold],
    added: row.added.map((each) => ({
      claim: each.claim,
      themes: each.themes.map(themeOf),
      mustHold: each.mustHold ?? false,
    })),
    hardened: row.hardened.map((each) => ({
      claim: each.claim,
      themes: each.themes.map(themeOf),
    })),
    tightened: row.tightened.map((each) => ({ ...each })),
    loosened: row.loosened.map((each) => ({
      ...each,
      reasons: [...each.reasons],
    })),
    removed: row.removed.map((each) => ({ ...each })),
    kept: row.kept.map((each) => ({
      ...each,
      theme: themeOf(each.theme),
      since: new Date(each.since),
    })),
    marks: row.marks.map(markOf),
    effects: row.effects.map((each) => ({
      claim: each.claim,
      change: each.change,
      after: figuresOf(each.after),
      taken: each.taken,
      agreement: agreementOf(each.agreement),
    })),
    estimate: Money.of(row.estimateAmount, row.estimateCurrency),
    stage: row.stage,
    before: figuresOf(row.before),
    after: row.after && figuresOf(row.after),
    agreement: agreementOf(row.agreement),
    declined: row.declined,
    pullRequestId:
      row.pullRequestId === null
        ? null
        : ConfigPullRequestId.of(row.pullRequestId),
    createdAt: row.createdAt,
    concludedAt: row.concludedAt,
    version: row.version,
  });

const changingOf = (proposal: JudgeProposal) => ({
  marks: proposal.marks.map(storedMarkOf),
  stage: proposal.stage,
  // A concluded proposal reads before on the runs it could mark, not the calibration's.
  before: storedFiguresOf(proposal.before),
  after: proposal.after && storedFiguresOf(proposal.after),
  agreement: proposal.agreement && storedAgreementOf(proposal.agreement),
  effects: proposal.effects.map((each) => ({
    claim: each.claim,
    change: each.change,
    after: storedFiguresOf(each.after),
    taken: each.taken,
    ...(each.agreement ? { agreement: storedAgreementOf(each.agreement) } : {}),
  })),
  declined: proposal.declined,
  pullRequestId: proposal.pullRequestId?.value ?? null,
  concludedAt: proposal.concludedAt,
});

// A replay gets one proposal for each piece of evidence; a few cover every claim tried on it.
const NO_BETTER_READ = 20;

@Injectable()
export class DrizzleJudgeProposalRepository implements JudgeProposalRepository {
  constructor(private readonly context: DrizzleContext) {}

  async find(id: JudgeProposalId): Promise<JudgeProposal | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(eq(judgeProposal.id, id.value)),
    );

    return found ? toProposal(found) : null;
  }

  async marking(run: RunId): Promise<JudgeProposal | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(
          sql`${judgeProposal.marks} @> ${JSON.stringify([{ run: run.value }])}::jsonb`,
        )
        .orderBy(desc(judgeProposal.createdAt))
        .limit(1),
    );

    return found ? toProposal(found) : null;
  }

  async provingAt(stationId: StationId): Promise<JudgeProposal | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(
          and(
            eq(judgeProposal.stationId, stationId.value),
            eq(judgeProposal.stage, 'proving'),
          ),
        ),
    );

    return found ? toProposal(found) : null;
  }

  async heldAt(stationId: StationId): Promise<JudgeProposal | null> {
    return firstOf(await this.allHeldAt(stationId)) ?? null;
  }

  async allHeldAt(stationId: StationId): Promise<readonly JudgeProposal[]> {
    return (
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(
          and(
            eq(judgeProposal.stationId, stationId.value),
            eq(judgeProposal.stage, 'held'),
          ),
        )
        .orderBy(desc(judgeProposal.createdAt), desc(judgeProposal.id))
    ).map(toProposal);
  }

  async noBetterOn(
    stationId: StationId,
    replayId: ReplayId,
  ): Promise<readonly JudgeProposal[]> {
    return (
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(
          and(
            eq(judgeProposal.stationId, stationId.value),
            eq(judgeProposal.replayId, replayId.value),
            eq(judgeProposal.stage, 'declined'),
            eq(judgeProposal.declined, 'no-better'),
          ),
        )
        .orderBy(desc(judgeProposal.concludedAt), desc(judgeProposal.id))
        .limit(NO_BETTER_READ)
    ).map(toProposal);
  }

  async madeFrom(stationId: StationId, evidence: string): Promise<boolean> {
    const found = await this.context.db
      .select({ id: judgeProposal.id })
      .from(judgeProposal)
      .where(
        and(
          eq(judgeProposal.stationId, stationId.value),
          eq(judgeProposal.evidence, evidence),
        ),
      )
      .limit(1);

    return found.length > 0;
  }

  async drafts(
    stationId: StationId,
    evidence: string,
  ): Promise<readonly JudgeProposal[]> {
    return (
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(
          and(
            eq(judgeProposal.stationId, stationId.value),
            eq(judgeProposal.origin, 'draft'),
            or(
              eq(judgeProposal.evidence, evidence),
              like(judgeProposal.evidence, `${evidence}#%`),
            ),
          ),
        )
        .orderBy(asc(judgeProposal.createdAt), asc(judgeProposal.id))
    ).map(toProposal);
  }

  async startedAtSince(stationId: StationId, since: Date): Promise<number> {
    const rows = await this.context.db
      .select({ started: count() })
      .from(judgeProposal)
      .where(
        and(
          eq(judgeProposal.stationId, stationId.value),
          eq(judgeProposal.origin, 'proof'),
          gte(judgeProposal.createdAt, since),
        ),
      );

    return firstOf(rows)?.started ?? 0;
  }

  async ofLineStartedSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly JudgeProposal[]> {
    return (
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(
          and(
            eq(judgeProposal.lineId, lineId.value),
            gte(judgeProposal.createdAt, since),
          ),
        )
    ).map(toProposal);
  }

  async add(proposal: JudgeProposal): Promise<void> {
    const { station } = proposal;

    await this.context.db
      .insert(judgeProposal)
      .values({
        id: proposal.id.value,
        workspaceId: station.workspaceId.value,
        teamId: station.teamId.value,
        lineId: station.lineId.value,
        stationId: station.stationId.value,
        stationKey: proposal.stationKey,
        setId: proposal.setId.value,
        replayId: proposal.replayId.value,
        seedCandidateId: proposal.seedCandidateId.value,
        fingerprint: proposal.fingerprint.value,
        rubricVersion: proposal.rubricVersion,
        origin: proposal.origin,
        evidence: proposal.evidence,
        claims: [...proposal.claims],
        passThreshold: proposal.passThreshold,
        mustHold: [...proposal.mustHold],
        added: proposal.added.map((each) => ({
          claim: each.claim,
          themes: [...each.themes],
          mustHold: each.mustHold,
        })),
        hardened: proposal.hardened.map((each) => ({
          claim: each.claim,
          themes: [...each.themes],
        })),
        removed: [...proposal.removed],
        tightened: proposal.tightened.map((each) => ({ ...each })),
        loosened: proposal.loosened.map((each) => ({
          ...each,
          reasons: [...each.reasons],
        })),
        kept: proposal.kept.map((each) => ({
          ...each,
          since: each.since.toISOString(),
        })),
        estimateAmount: proposal.estimate.amount,
        estimateCurrency: proposal.estimate.currency,
        createdAt: proposal.createdAt,
        version: proposal.version,
        ...changingOf(proposal),
      })
      .catch((error: unknown) => {
        if (violates(error, UNIQUE_VIOLATION, EVIDENCE_AT_STATION)) {
          throw new JudgeProposalExistsError(station.stationId);
        }
        throw error;
      });
  }

  async save(proposal: JudgeProposal): Promise<void> {
    const at = and(
      eq(judgeProposal.id, proposal.id.value),
      eq(judgeProposal.version, proposal.version),
    );
    const written = proposal.isDeleted
      ? await this.context.db
          .delete(judgeProposal)
          .where(at)
          .returning({ id: judgeProposal.id })
      : await this.context.db
          .update(judgeProposal)
          .set({ ...changingOf(proposal), version: proposal.version + 1 })
          .where(at)
          .returning({ id: judgeProposal.id });

    if (written.length === 0) {
      throw new JudgeProposalVersionConflictError(proposal.id);
    }
  }

  async ofTeam(teamId: TeamId): Promise<readonly JudgeProposal[]> {
    return (
      await this.context.db
        .select()
        .from(judgeProposal)
        .where(eq(judgeProposal.teamId, teamId.value))
        .orderBy(desc(judgeProposal.createdAt), desc(judgeProposal.id))
    ).map(toProposal);
  }
}

@Injectable()
export class DrizzleJudgeProposalSpends implements JudgeProposalSpendRepository {
  constructor(private readonly context: DrizzleContext) {}

  async record(spend: JudgeProposalSpend): Promise<void> {
    const row = {
      workspaceId: spend.workspaceId.value,
      purpose: spend.purpose,
      key: spend.key,
      proposalId: spend.proposalId.value,
      amount: spend.spent.amount,
      currency: spend.spent.currency,
      spentAt: spend.at,
    };

    await this.context.db
      .insert(judgeProposalSpend)
      .values(row)
      .onConflictDoUpdate({
        target: [
          judgeProposalSpend.workspaceId,
          judgeProposalSpend.purpose,
          judgeProposalSpend.key,
        ],
        set: {
          amount: row.amount,
          currency: row.currency,
          spentAt: row.spentAt,
        },
      });
  }

  async ofProposals(
    ids: readonly JudgeProposalId[],
  ): Promise<readonly JudgeProposalSpend[]> {
    if (ids.length === 0) {
      return [];
    }

    return (
      await this.context.db
        .select()
        .from(judgeProposalSpend)
        .where(
          inArray(
            judgeProposalSpend.proposalId,
            ids.map((each) => each.value),
          ),
        )
    ).map((row) => ({
      workspaceId: WorkspaceId.of(row.workspaceId),
      purpose: row.purpose,
      key: row.key,
      proposalId: JudgeProposalId.of(row.proposalId),
      spent: Money.of(row.amount, row.currency),
      at: row.spentAt,
    }));
  }
}
