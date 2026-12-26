import { t } from '@/lib/i18n';
import { listOf } from '@/lib/list-format';

export const namesOf = (
  people: readonly { readonly name: string }[],
): string => {
  const names = people.map(
    (each) => each.name.trim() || t('members.peopleList.someone'),
  );

  return listOf(names);
};
