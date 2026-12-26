import { SquareMousePointer, Wrench } from 'lucide-react';

import {
  Property,
  PropertyList,
} from '@/components/features/stations/config/PropertyList';
import { TabSection } from '@/components/features/stations/TabSection';
import { RepositoryHostLogo } from '@/components/shared/RepositoryHostLogo';
import type { LineResponseDto, StationToolResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

const ICON = 'mt-0.75 size-3.5 shrink-0 text-muted-foreground';

type LinePropertiesProps = {
  line: LineResponseDto;
  skills: readonly string[];
  tools: readonly StationToolResponseDto[];
};

export function LineProperties({ line, skills, tools }: LinePropertiesProps) {
  return (
    <TabSection level={3} title={t('stations.lineProperties.title')}>
      <PropertyList>
        <Property label={t('stations.lineProperties.name')}>
          {line.name}
        </Property>
        <Property label={t('stations.lineProperties.repositories')}>
          {line.repositories.length === 0 ? (
            <span className="text-muted-foreground">
              {t('stations.lineProperties.none')}
            </span>
          ) : (
            <ul
              aria-label={t('stations.lineProperties.repositories')}
              className="flex flex-col gap-1.5"
            >
              {line.repositories.map((repository) => (
                <li key={repository.fullName}>
                  <a
                    href={repository.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-w-0 items-start gap-2 hover:underline"
                  >
                    <RepositoryHostLogo
                      host={repository.host}
                      className={ICON}
                    />
                    <span className="min-w-0 break-words">
                      {repository.fullName}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Property>
        <Property label={t('stations.lineProperties.skills')}>
          {skills.length === 0 ? (
            <span className="text-muted-foreground">
              {t('stations.lineProperties.none')}
            </span>
          ) : (
            <ul
              aria-label={t('stations.lineProperties.skills')}
              className="flex flex-col gap-1.5"
            >
              {skills.map((skill) => (
                <li key={skill} className="flex min-w-0 items-start gap-2">
                  <SquareMousePointer aria-hidden className={ICON} />
                  <span className="min-w-0 break-words">{skill}</span>
                </li>
              ))}
            </ul>
          )}
        </Property>
        <Property label={t('stations.lineProperties.tools')}>
          {tools.length === 0 ? (
            <span className="text-muted-foreground">
              {t('stations.lineProperties.none')}
            </span>
          ) : (
            <ul
              aria-label={t('stations.lineProperties.tools')}
              className="flex flex-col gap-1.5"
            >
              {tools.map((tool) => (
                <li key={tool.value} className="flex min-w-0 items-start gap-2">
                  <Wrench aria-hidden className={ICON} />
                  <span className="min-w-0 break-words">{tool.called}</span>
                </li>
              ))}
            </ul>
          )}
        </Property>
      </PropertyList>
    </TabSection>
  );
}
