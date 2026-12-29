import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { t } from '@/lib/i18n';
import type { ConnectedPerson } from '@/lib/integration';

type IntegrationPeopleProps = {
  people: readonly ConnectedPerson[];
};

export function IntegrationPeople({ people }: IntegrationPeopleProps) {
  if (people.length === 0) {
    return t('integrations.integrationPeople.empty');
  }

  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {people.map((each) => (
        <li key={each.id} className="flex items-center gap-1.5">
          <span aria-hidden className="flex">
            <PersonAvatar person={each} />
          </span>
          {each.name}
        </li>
      ))}
    </ul>
  );
}
