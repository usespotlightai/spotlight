import { GitBranch } from 'lucide-react';

import { CheckboxSelect } from '@/components/features/stations/CheckboxSelect';
import { useRepositories } from '@/hooks/api/useRepositories';
import { t } from '@/lib/i18n';

type RepositoriesSelectProps = {
  slug: string | undefined;
  value: readonly string[];
  onChange: (repositories: string[]) => void;
  none?: string;
  readOnlyBecause?: string;
  className?: string;
};

export function RepositoriesSelect({
  slug,
  value,
  onChange,
  none = t('stations.repositoriesSelect.noRepositories'),
  readOnlyBecause,
  className,
}: RepositoriesSelectProps) {
  const { data: available } = useRepositories(slug);

  const names = [
    ...new Set([...(available ?? []).map((each) => each.fullName), ...value]),
  ].sort();

  return (
    <CheckboxSelect
      label={t('stations.repositoriesSelect.repositories')}
      icon={GitBranch}
      options={names}
      value={value}
      onChange={onChange}
      none={none}
      many={(count) =>
        t('stations.repositoriesSelect.repositoryCount', { count })
      }
      empty={t('stations.repositoriesSelect.noRepositoriesToChooseFrom')}
      readOnlyBecause={readOnlyBecause}
      className={className}
    />
  );
}
