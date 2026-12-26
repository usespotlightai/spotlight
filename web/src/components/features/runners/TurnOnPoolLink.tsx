import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';

type TurnOnPoolLinkProps = {
  name: string;
  path: string;
};

export function TurnOnPoolLink({ name, path }: TurnOnPoolLinkProps) {
  return (
    <ButtonLink to={path} variant="outline">
      {t('runners.turnOnPoolLink.label', { name })}
    </ButtonLink>
  );
}
