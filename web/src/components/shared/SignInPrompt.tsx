import { Link, useLocation } from 'react-router';

import { Translated } from '@/components/shared/Translated';
import { t } from '@/lib/i18n';

type SignInPromptProps = {
  signedIn: boolean;
};

const LINK = 'font-medium text-foreground underline underline-offset-2';

export function SignInPrompt({ signedIn }: SignInPromptProps) {
  const location = useLocation();

  if (signedIn) {
    return (
      <p className="text-muted-foreground text-sm">
        {t('shared.signInPrompt.onlyTeamMembersCanAnswer')}
      </p>
    );
  }

  const login = (
    <Link to="/login" state={{ from: location }} className={LINK} />
  );

  return (
    <p className="text-muted-foreground text-sm">
      <Translated
        message="shared.signInPrompt.logInToAnswer"
        parts={{ login, signup: login }}
      />
    </p>
  );
}
