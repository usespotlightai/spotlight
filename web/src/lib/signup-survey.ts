import type { SignupSurveyRequestDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export type JobFunction = SignupSurveyRequestDto['jobFunction'];

export const JOB_FUNCTIONS: readonly {
  readonly value: JobFunction;
  readonly label: string;
}[] = [
  { value: 'marketing', label: t('common.signupSurvey.marketing') },
  { value: 'leadership', label: t('common.signupSurvey.leadership') },
  {
    value: 'product-management',
    label: t('common.signupSurvey.productManagement'),
  },
  {
    value: 'sales-success',
    label: t('common.signupSurvey.salesSuccess'),
  },
  { value: 'data', label: t('common.signupSurvey.data') },
  { value: 'student', label: t('common.signupSurvey.student') },
  { value: 'engineering', label: t('common.signupSurvey.engineering') },
  { value: 'founder', label: t('common.signupSurvey.founder') },
  { value: 'other', label: t('common.signupSurvey.other') },
];

export const jobFunctionOf = (value: string | null): JobFunction | null =>
  JOB_FUNCTIONS.find((each) => each.value === value)?.value ?? null;
