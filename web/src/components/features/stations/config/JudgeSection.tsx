import { AuthoredText } from '@/components/features/stations/config/AuthoredText';
import { JudgeClaims } from '@/components/features/stations/config/JudgeClaims';
import {
  Property,
  PropertyList,
} from '@/components/features/stations/config/PropertyList';
import { TabSection } from '@/components/features/stations/TabSection';
import { ExpandableText } from '@/components/shared/ExpandableText';
import type { StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { CLAIMS_LABEL, formatPassThreshold, JUDGE_NOTE } from '@/lib/judge';
import { nonEmpty } from '@/lib/non-empty';

type JudgeSectionProps = {
  station: StationResponseDto;
  // Why the station can't calibrate yet, said before any search is refused.
  calibrationNote?: string | null;
  // Who judges the team's readings; null while judging is held.
  judgedBy?: string | null;
};

export function JudgeSection({
  station,
  calibrationNote,
  judgedBy,
}: JudgeSectionProps) {
  const { judge, referenceQuestion } = station;

  return (
    <TabSection
      title={t('stations.judgeSection.title')}
      description={JUDGE_NOTE}
    >
      <PropertyList>
        {referenceQuestion !== null && (
          <Property
            label={t('stations.judgeSection.asks')}
            slot="reference-question"
          >
            {referenceQuestion}
          </Property>
        )}
        {judge && (
          <Property
            label={t('stations.judgeSection.passCondition')}
            slot="pass-share"
          >
            {formatPassThreshold(judge.passThreshold)}
          </Property>
        )}
        {nonEmpty(judgedBy) && (
          <Property
            label={t('stations.judgeSection.judgedBy')}
            slot="judged-by"
          >
            {judgedBy}
          </Property>
        )}
      </PropertyList>
      {nonEmpty(calibrationNote) && (
        <p
          data-slot="calibration-note"
          className="text-sm leading-5 text-muted-foreground"
        >
          {calibrationNote}
        </p>
      )}
      {judge && (
        <AuthoredText label={CLAIMS_LABEL}>
          <ExpandableText what={t('stations.judgeSection.claims')} size="tall">
            <JudgeClaims claims={judge.claims} />
          </ExpandableText>
        </AuthoredText>
      )}
    </TabSection>
  );
}
