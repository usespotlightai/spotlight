import type { SignupSurveyRequestDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export type JobFunction = SignupSurveyRequestDto['jobFunction'];

export const JOB_FUNCTIONS: readonly {
  readonly value: JobFunction;
  readonly label: string;
}[] = [
  { value: 'marketing', label: t('common.signupSurvey.jobFunction.marketing') },
  {
    value: 'leadership',
    label: t('common.signupSurvey.jobFunction.leadership'),
  },
  {
    value: 'product-management',
    label: t('common.signupSurvey.jobFunction.productManagement'),
  },
  {
    value: 'sales-success',
    label: t('common.signupSurvey.jobFunction.salesSuccess'),
  },
  { value: 'data', label: t('common.signupSurvey.jobFunction.data') },
  { value: 'student', label: t('common.signupSurvey.jobFunction.student') },
  {
    value: 'engineering',
    label: t('common.signupSurvey.jobFunction.engineering'),
  },
  { value: 'founder', label: t('common.signupSurvey.jobFunction.founder') },
  { value: 'other', label: t('common.signupSurvey.jobFunction.other') },
];

export const jobFunctionOf = (value: string | null): JobFunction | null =>
  JOB_FUNCTIONS.find((each) => each.value === value)?.value ?? null;
