export interface SeenGoalTerms {
  readonly doneWhen: string;
  readonly lineIds: readonly string[];
  readonly budgetDollars: number;
}

export type GoalDecision =
  // The terms that the person read, so that nobody approves others.
  | { readonly kind: 'approve'; readonly terms: SeenGoalTerms }
  | { readonly kind: 'approve-terms'; readonly terms: SeenGoalTerms }
  | { readonly kind: 'dismiss' }
  | { readonly kind: 'dismiss-terms' }
  | { readonly kind: 'stop' }
  | { readonly kind: 'reopen' };

export class DecideGoalCommand {
  constructor(
    readonly teamId: string,
    readonly goalId: string,
    readonly decidedBy: string,
    readonly decision: GoalDecision,
  ) {}
}
