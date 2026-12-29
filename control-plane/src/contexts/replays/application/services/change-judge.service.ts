import type {
  AskedRound,
  ChangeJudgeSessionsPort,
} from '@replays/application/ports/change-judge-sessions.port';
import type {
  ChangeJudgeOrder,
  ChangeJudgePort,
} from '@replays/application/ports/change-judge.port';
import type { JudgedRunsPort } from '@replays/application/ports/judged-runs.port';
import type {
  SessionWaiting,
  SettledSession,
  SessionRefused,
} from '@replays/application/ports/session-outcomes';
import type { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import {
  inapplicableClaimsOf,
  judgeFoundInapplicable,
} from '@replays/domain/services/claim-applicability';
import { splitEffectClaims } from '@replays/domain/services/effect-claims';
import { groundedVerdict } from '@replays/domain/services/grounded-verdict';
import { guardedGuidanceOf } from '@replays/domain/services/guarded-guidance';
import {
  JudgeEvidence,
  referenceQuestionOf,
} from '@replays/domain/services/judge-evidence';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import type { JudgingFailureCode } from '@replays/domain/value-objects/judging-failure.vo';
import { itemAt } from '@shared-kernel/domain/item-at';

const unjudged = (failure: JudgingFailureCode): ChangeJudgment => ({
  judged: false,
  failure,
});

export class ChangeJudge implements ChangeJudgePort {
  constructor(
    private readonly runs: JudgedRunsPort,
    private readonly accepted: AcceptedChanges,
    private readonly sessions: ChangeJudgeSessionsPort,
  ) {}

  async judge(
    order: ChangeJudgeOrder,
  ): Promise<ChangeJudgment | SessionWaiting | SessionRefused> {
    const [run, accepted] = await Promise.all([
      this.runs.of(order.round.runId),
      this.accepted.of(
        AcceptedReference.of({
          run: order.reference,
          stacks: order.referenceStacks,
        }),
      ),
    ]);

    if (!run) {
      return unjudged('no-evidence');
    }

    const evidence = JudgeEvidence.of({
      title: run.title,
      description: run.description,
      steps: run.steps,
      hunks: run.hunks,
      stationRound: run.stationRound,
    });

    if (evidence.isEmpty) {
      return unjudged('no-evidence');
    }

    const reference = accepted ? evidence.referenceOf(accepted) : null;

    if (!accepted || !reference) {
      return unjudged('no-reference');
    }

    const { claims } = order.criteria;
    const inapplicable = inapplicableClaimsOf(claims, accepted);
    const split = splitEffectClaims(claims, run.steps, {
      task: run.taskBranch,
      base: run.baseBranch,
    });
    const judged = split.judged.filter(
      (each) => !inapplicable.some((other) => other.index === each.index),
    );
    const asked = judged.map((each) => each.claim);
    const answer = await this.sessions.judge({
      workspaceId: order.workspaceId,
      judge: order.judge,
      judgeProfile: order.judgeProfile,
      round: order.round,
      claims: asked,
      title: evidence.title,
      description: evidence.description,
      stationRound: evidence.stationRound,
      steps: evidence.steps,
      stepsLeftOut: evidence.stepsLeftOut,
      hunks: evidence.hunks,
      hunksLeftOut: evidence.hunksLeftOut,
      reference,
      guidanceRequested: order.guidanceRequested,
      blockedTools: run.blockedTools,
      replayed: run.replayed,
    });

    if (answer.status === 'waiting' || answer.status === 'refused') {
      return answer;
    }
    if (answer.status === 'failed') {
      return unjudged(answer.failure);
    }

    const grounded = groundedVerdict(asked, answer.verdict, evidence);

    if (!grounded.grounded) {
      return unjudged(grounded.failure);
    }

    const claimResults = claims.map(() => false);

    judged.forEach((each, at) => {
      claimResults[each.index] = grounded.claimResults[at] ?? false;
    });
    for (const each of split.settled) {
      claimResults[each.index] = each.met;
    }

    return {
      judged: true,
      reference: grounded.reference,
      claimResults,
      inapplicable: [
        ...inapplicable.map((each) => each.index),
        ...judgeFoundInapplicable(
          grounded.inapplicable,
          evidence.stationRound !== null,
        ).flatMap((at) => {
          const claim = itemAt(judged, at);

          return claim ? [claim.index] : [];
        }),
      ].sort((one, other) => one - other),
      reasons: [
        ...grounded.reasons.map((reason) => ({
          text: reason.text,
          steps: reason.citations.flatMap((each) =>
            each.step === null ? [] : [each.step],
          ),
          hunks: reason.citations.flatMap((each) =>
            each.hunk === null ? [] : [each.hunk],
          ),
          claim:
            reason.claim === null
              ? null
              : (judged[reason.claim]?.index ?? null),
        })),
        ...split.settled.map((each) => ({
          text: each.reason,
          steps: each.steps,
          hunks: [],
          claim: each.index,
        })),
        ...inapplicable.map((each) => ({
          text: each.reason,
          steps: [],
          hunks: [],
          claim: each.index,
        })),
      ],
      guidance: order.guidanceRequested
        ? (guardedGuidanceOf(answer.guidance, order.criteria) ??
          split.settled.find((each) => !each.met)?.guidance ??
          null)
        : null,
      model: answer.model,
      question: referenceQuestionOf(accepted),
    };
  }

  withdraw(asked: AskedRound): Promise<boolean> {
    return this.sessions.withdraw(asked);
  }

  roundOf(session: SettledSession): ChangeJudgingRound | null {
    return this.sessions.roundOf(session);
  }
}
