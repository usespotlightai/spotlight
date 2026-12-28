import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export type SearchPolicyField =
  | 'monthlyCeiling'
  | 'canaryMonthlyCeiling'
  | 'currency'
  | 'ceiling'
  | 'period'
  | 'cooldown'
  | 'iterations'
  | 'repeats'
  | 'objective'
  | 'keep'
  | 'requestsPerDay'
  | 'catastropheMargin'
  | 'gateTasks'
  | 'gateWaitDays';

const TERRAFORM_NAMES: Readonly<Record<SearchPolicyField, string>> = {
  monthlyCeiling: 'monthly_ceiling',
  canaryMonthlyCeiling: 'canary_monthly_ceiling',
  currency: 'currency',
  ceiling: 'ceiling',
  period: 'period',
  cooldown: 'cooldown',
  iterations: 'iterations',
  repeats: 'repeats',
  objective: 'objective',
  keep: 'keep',
  requestsPerDay: 'requests_per_day',
  catastropheMargin: 'catastrophe_margin',
  gateTasks: 'gate_tasks',
  gateWaitDays: 'gate_wait_days',
};

export class InvalidSearchPolicyError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: SearchPolicyField,
    reason: string,
  ) {
    super(`Search ${TERRAFORM_NAMES[field]} ${reason}.`);
    this.name = 'InvalidSearchPolicyError';
  }
}
