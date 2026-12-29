import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import {
  awaitsValue,
  describeValue,
  setValueOfLabel,
  type WorkspaceSecret,
} from '@/lib/secret';

type SecretValueProps = {
  secret: WorkspaceSecret;
  onSetValue: () => void;
};

export function SecretValue({ secret, onSetValue }: SecretValueProps) {
  if (secret.valueOrigin === 'terraform') {
    return (
      <Button variant="outline" disabled>
        {t('secrets.secret.manageInTerraform')}
      </Button>
    );
  }

  if (!secret.settable) {
    return (
      <span className="whitespace-nowrap text-muted-foreground text-xs">
        {describeValue(secret)}
      </span>
    );
  }

  const awaiting = awaitsValue(secret);

  return (
    <Button
      variant={awaiting ? 'default' : 'outline'}
      aria-label={setValueOfLabel(secret)}
      onClick={onSetValue}
    >
      {awaiting ? t('secrets.secret.setValue') : t('secrets.secret.replace')}
    </Button>
  );
}
