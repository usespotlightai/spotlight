import type { JudgedRunsPort } from '@replays/application/ports/judged-runs.port';
import type {
  PairJudgeOrder,
  PairJudgePort,
} from '@replays/application/ports/pair-judge.port';
import {
  allSettled,
  type SessionWaiting,
  type SettledSession,
  type SessionRefused,
} from '@replays/application/ports/session-outcomes';
import type {
  AskedComparison,
  SideBySideJudgeSessionsPort,
} from '@replays/application/ports/side-by-side-judge-sessions.port';
import type { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { groundedPair } from '@replays/domain/services/grounded-pair';
import {
  PairEvidence,
  pairShapeOf,
} from '@replays/domain/services/pair-evidence';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { PairOutcome } from '@replays/domain/value-objects/entry-pairing.vo';
import type { JudgingFailureCode } from '@replays/domain/value-objects/judging-failure.vo';
import type { PairJudgment } from '@replays/domain/value-objects/pair-judgment';
import type { PairWinner } from '@replays/domain/value-objects/pair-order';
import type { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import { itemAt } from '@shared-kernel/domain/item-at';

const OUTCOME_OF: Readonly<Record<PairWinner, PairOutcome>> = {
  run: 'win',
  other: 'loss',
  tie: 'tie',
};

const unjudged = (failure: JudgingFailureCode): PairJudgment => ({
  judged: false,
  failure,
});

export class PairJudge implements PairJudgePort {
  constructor(
    private readonly runs: JudgedRunsPort,
    private readonly accepted: AcceptedChanges,
    private readonly sessions: SideBySideJudgeSessionsPort,
  ) {}

  async judge(
    order: PairJudgeOrder,
  ): Promise<PairJudgment | SessionWaiting | SessionRefused> {
    const { runId, otherRunId } = order.round;
    const [run, other, accepted] = await Promise.all([
      this.runs.of(runId),
      this.runs.of(otherRunId),
      this.accepted.of(
        AcceptedReference.of({
          run: order.reference,
          stacks: order.referenceStacks,
        }),
      ),
    ]);

    if (!run || !other) {
      return unjudged('no-evidence');
    }
    if (!accepted) {
      return unjudged('no-reference');
    }

    const shape = pairShapeOf(run, other, accepted);

    if (!shape.comparable) {
      return unjudged(shape.failure);
    }

    const shown = order.orders.flatMap((pass) => {
      const evidence = PairEvidence.of({
        kind: shape.kind,
        run,
        other,
        order: pass,
        title: run.title,
        description: run.description,
        reference: accepted,
      });

      return evidence.reference && !evidence.isEmpty
        ? [{ pass, evidence, reference: evidence.reference }]
        : [];
    });

    if (shown.length === 0 || shown.length !== order.orders.length) {
      return unjudged('no-evidence');
    }

    const judged = allSettled(
      await Promise.all(
        shown.map(({ pass, evidence, reference }) =>
          this.sessions.judgePair({
            workspaceId: order.workspaceId,
            judge: order.judge,
            judgeProfile: order.judgeProfile,
            round: order.round,
            pass,
            claims: order.criteria.claims,
            title: evidence.title,
            description: evidence.description,
            a: evidence.a,
            b: evidence.b,
            reference,
          }),
        ),
      ),
    );

    if ('status' in judged) {
      return judged;
    }

    const refused = judged.find((each) => each.status === 'refused');

    if (refused?.status === 'refused') {
      return refused;
    }

    const failed = judged.find((each) => each.status === 'failed');

    if (failed?.status === 'failed') {
      return unjudged(failed.failure);
    }

    const passes = judged.flatMap((each, at) => {
      const seen = itemAt(shown, at);

      return each.status === 'judged' && seen !== undefined
        ? [{ verdict: each.verdict, evidence: seen.evidence }]
        : [];
    });
    const model = judged.find((each) => each.status === 'judged')?.model;
    const grounded = groundedPair(passes);

    if (model === undefined) {
      return unjudged('no-evidence');
    }
    if (!grounded.grounded) {
      return unjudged(grounded.failure);
    }

    return {
      judged: true,
      passes: grounded.passes.map((pass) => ({
        ownShownFirst: pass.runShownFirst,
        outcome: OUTCOME_OF[pass.winner],
        reasons: pass.reasons.map((each) => ({
          text: each.text,
          ownHunks: [...each.runHunks],
          theirHunks: [...each.otherHunks],
          ownSteps: [...each.runSteps],
          theirSteps: [...each.otherSteps],
        })),
      })),
      model,
    };
  }

  withdraw(asked: AskedComparison): Promise<boolean> {
    return this.sessions.withdraw(asked);
  }

  roundOf(session: SettledSession): SideBySideJudgingRound | null {
    return this.sessions.roundOf(session);
  }
}
