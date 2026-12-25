import { CopyBlock } from '@/components/shared/CopyBlock';
import { atAddress } from '@/lib/cli-command';
import { t } from '@/lib/i18n';

type SetupSkillCommandProps = {
  origin: string;
};

export function SetupSkillCommand({ origin }: SetupSkillCommandProps) {
  return (
    <div className="flex w-full flex-col gap-2">
      <CopyBlock
        text={atAddress('spotlight skills add setup', origin)}
        label={t('onboarding.setupSkillCommand.copyCommand')}
      />
      <p className="text-muted-foreground text-sm leading-6">
        {t('onboarding.setupSkillCommand.runItInTheRepository')}
      </p>
    </div>
  );
}
