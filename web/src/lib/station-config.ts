import type {
  InsightsConfigChangeResponseDto,
  RunConfigChangeResponseDto,
  StationChangeResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { formatImage } from '@/lib/run';

export type ConfigChange = RunConfigChangeResponseDto;

export type RecordedChange =
  | StationChangeResponseDto
  | InsightsConfigChangeResponseDto;

const SHORT_FINGERPRINT = 8;

export const shortFingerprint = (fingerprint: string): string =>
  fingerprint.slice(0, SHORT_FINGERPRINT);

const PART_LABELS: Record<ConfigChange['part'], string> = {
  prompt: t('stations.stationConfig.prompt'),
  harness: t('stations.stationConfig.harness'),
  model: t('stations.stationConfig.model'),
  effort: t('stations.stationConfig.effort'),
  profile: t('stations.stationConfig.profile'),
  image: t('stations.stationConfig.image'),
  repository: t('stations.stationConfig.repository'),
  skill: t('stations.stationConfig.skill'),
  tool: t('stations.stationConfig.tool'),
  decisions: t('stations.stationConfig.decisions'),
  memories: t('stations.stationConfig.memories'),
  memory: t('stations.stationConfig.memory'),
  judge: t('stations.stationConfig.judge'),
};

const isConfigPart = (part: string): part is ConfigChange['part'] =>
  Object.hasOwn(PART_LABELS, part);

export const configChangesOf = (
  changes: readonly RecordedChange[],
): ConfigChange[] =>
  changes.flatMap(({ part, ...rest }) =>
    isConfigPart(part) ? [{ ...rest, part }] : [],
  );

export const CHANGED_WITHIN: Partial<Record<ConfigChange['part'], string>> = {
  repository: t('stations.stationConfig.setupChanged'),
  profile: t('stations.stationConfig.settingsChanged'),
};

export const shownValue = (
  part: ConfigChange['part'],
  value: string | null,
): string | null =>
  nonEmpty(value) && part === 'image' ? formatImage(value) : value;
