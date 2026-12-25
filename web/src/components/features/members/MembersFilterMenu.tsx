import { useSearchParams } from 'react-router';

import { FilterMenu } from '@/components/shared/filter/FilterMenu';
import { FilterRow } from '@/components/shared/filter/FilterRow';
import { ChoiceSelect } from '@/components/shared/form/ChoiceSelect';
import { t } from '@/lib/i18n';
import { MEMBER_SHOWS, SHOW_PARAM, showOf } from '@/lib/members';
import { nonEmpty } from '@/lib/non-empty';

export function MembersFilterMenu() {
  const [params, setParams] = useSearchParams();
  const show = showOf(params);

  const change = (next: string | null) =>
    setParams(nonEmpty(next) ? { [SHOW_PARAM]: next } : {}, {
      replace: true,
    });

  return (
    <FilterMenu
      label={t('members.membersFilterMenu.filterMembers')}
      compact
      triggerSize="regular"
      applied={show ? 1 : 0}
      onClear={() => change(null)}
    >
      <FilterRow compact label={t('members.membersFilterMenu.show')}>
        <ChoiceSelect
          compact
          label={t('members.membersFilterMenu.show')}
          choices={MEMBER_SHOWS}
          value={show}
          placeholder={t('members.membersFilterMenu.everyone')}
          className="w-36"
          onChange={change}
        />
      </FilterRow>
    </FilterMenu>
  );
}
