import { CopyIcon } from '@/components/shared/CopyIcon';
import { IconAction } from '@/components/shared/IconAction';
import { useCopied } from '@/hooks/useCopied';
import { t } from '@/lib/i18n';

type CopyIconActionProps = {
  text: string;
  label: string;
};

export function CopyIconAction({ text, label }: CopyIconActionProps) {
  const { copied, copy } = useCopied();

  return (
    <IconAction
      label={copied ? t('common.action.copied') : label}
      tip={copied ? t('common.action.copied') : t('shared.copyIconAction.copy')}
      onClick={() => void copy(text)}
    >
      <CopyIcon copied={copied} />
    </IconAction>
  );
}
