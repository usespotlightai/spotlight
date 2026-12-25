import { useId } from 'react';

import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { FieldInput } from '@/components/shared/form/FieldInput';
import { t } from '@/lib/i18n';
import {
  JOB_FUNCTIONS,
  type JobFunction,
  jobFunctionOf,
} from '@/lib/signup-survey';

type SignupSurveyFieldsProps = {
  jobFunction: JobFunction | null;
  referralSource: string;
  onJobFunctionChange: (jobFunction: JobFunction | null) => void;
  onReferralSourceChange: (referralSource: string) => void;
};

export function SignupSurveyFields({
  jobFunction,
  referralSource,
  onJobFunctionChange,
  onReferralSourceChange,
}: SignupSurveyFieldsProps) {
  const referralId = useId();

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-2">
        <p className="font-medium text-foreground">
          {t('shell.signupSurveyFields.whatIsYourRole')}
        </p>
        <ChoiceSelect
          label={t('shell.signupSurveyFields.role')}
          choices={JOB_FUNCTIONS}
          value={jobFunction}
          placeholder={t('shell.signupSurveyFields.selectYourRole')}
          clearable={false}
          onChange={(value) => onJobFunctionChange(jobFunctionOf(value))}
          input
        />
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor={referralId} className="text-foreground">
          <span className="font-medium">
            {t('shell.signupSurveyFields.whereDidYouHearAbout')}
          </span>{' '}
          <span className="text-muted-foreground">
            {t('shell.signupSurveyFields.optional')}
          </span>
        </label>
        <FieldInput
          id={referralId}
          name="referralSource"
          type="text"
          autoComplete="off"
          maxLength={200}
          placeholder={t('shell.signupSurveyFields.forExampleAColleagueOr')}
          value={referralSource}
          onChange={(event) => onReferralSourceChange(event.target.value)}
          className="h-9 bg-card"
        />
      </div>
    </div>
  );
}
