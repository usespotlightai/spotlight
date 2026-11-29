import type { ChangeJudgeSessionsPort } from '@replays/application/ports/change-judge-sessions.port';
import type {
  ChangeJudgeOrder,
  ChangeJudgePort,
} from '@replays/application/ports/change-judge.port';
import type { JudgedRunsPort } from '@replays/application/ports/judged-runs.port';
import type {
  SessionWaiting,
  SettledSession,
} from '@replays/application/ports/session-outcomes';
import type { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { groundedVerdict } from '@replays/domain/services/grounded-verdict';
import { guardedGuidanceOf } from '@replays/domain/services/guarded-guidance';
import { JudgeEvidence } from '@replays/domain/services/judge-evidence';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import type { JudgingFailureCode } from '@replays/domain/value-objects/judging-failure.vo';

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
  ): Promise<ChangeJudgment | SessionWaiting> {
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
    });

    if (evidence.isEmpty) {
      return unjudged('no-evidence');
    }

    const reference = accepted ? evidence.referenceOf(accepted) : null;

    if (!reference) {
      return unjudged('no-reference');
    }

    const answer = await this.sessions.judge({
      workspaceId: order.workspaceId,
      round: order.round,
      claims: order.criteria.claims,
      title: evidence.title,
      description: evidence.description,
      steps: evidence.steps,
      stepsLeftOut: evidence.stepsLeftOut,
      hunks: evidence.hunks,
      hunksLeftOut: evidence.hunksLeftOut,
      reference,
      guidanceRequested: order.guidanceRequested,
      blockedTools: run.blockedTools,
    });

    if (answer.status === 'waiting') {
      return answer;
    }
    if (answer.status === 'failed') {
      return unjudged(answer.failure);
    }

    const grounded = groundedVerdict(order.criteria, answer.verdict, evidence);

    if (!grounded.grounded) {
      return unjudged(grounded.failure);
    }

    return {
      judged: true,
      reference: grounded.reference,
      claimResults: grounded.claimResults,
      reasons: grounded.reasons.map((reason) => ({
        text: reason.text,
        steps: reason.citations.flatMap((each) =>
          each.step === null ? [] : [each.step],
        ),
        hunks: reason.citations.flatMap((each) =>
          each.hunk === null ? [] : [each.hunk],
        ),
        claim: reason.claim,
      })),
      guidance: order.guidanceRequested
        ? guardedGuidanceOf(answer.guidance, order.criteria)
        : null,
      model: answer.model,
    };
  }

  roundOf(session: SettledSession): ChangeJudgingRound | null {
    return this.sessions.roundOf(session);
  }
}
