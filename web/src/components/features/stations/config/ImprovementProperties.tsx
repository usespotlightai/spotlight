import {
  Property,
  PropertyList,
} from '@/components/features/stations/config/PropertyList';
import { TabSection } from '@/components/features/stations/TabSection';
import { t } from '@/lib/i18n';
import {
  durationWords,
  type SearchPolicy,
  searchCost,
  searchPolicyNote,
} from '@/lib/search-policy';

export function ImprovementProperties({ policy }: { policy: SearchPolicy }) {
  return (
    <TabSection
      level={3}
      title={t('stations.improvementProperties.automaticImprovement')}
      description={policy.enabled ? searchPolicyNote(policy) : undefined}
    >
      <div data-slot="search-policy">
        <PropertyList>
          {policy.enabled ? (
            <>
              <Property label={t('stations.improvementProperties.searches')}>
                {t('stations.improvementProperties.everyPeriod', {
                  period: durationWords(policy.period),
                })}
              </Property>
              <Property label={t('stations.improvementProperties.budget')}>
                {searchCost(policy)}
              </Property>
            </>
          ) : (
            <Property label={t('stations.improvementProperties.searches')}>
              <span className="text-muted-foreground">
                {t('stations.improvementProperties.off')}
              </span>
            </Property>
          )}
        </PropertyList>
      </div>
    </TabSection>
  );
}
