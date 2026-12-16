import { AuthoredText } from '@/components/features/stations/config/AuthoredText';
import { JudgeClaims } from '@/components/features/stations/config/JudgeClaims';
import {
  Property,
  PropertyList,
} from '@/components/features/stations/config/PropertyList';
import { TabSection } from '@/components/features/stations/TabSection';
import { ExpandableText } from '@/components/shared/ExpandableText';
import type { StationResponseDto } from '@/lib/api';
import { CLAIMS_LABEL, formatPassThreshold, JUDGE_NOTE } from '@/lib/judge';
import { nonEmpty } from '@/lib/non-empty';

type JudgeSectionProps = {
  station: StationResponseDto;
  // Why the station can't calibrate yet, said before any search is refused.
  calibrationNote?: string | null;
  // Who judges the team's readings, or why its judging is held.
  judgedBy?: string | null;
};

export function JudgeSection({
  station,
  calibrationNote,
  judgedBy,
}: JudgeSectionProps) {
  const { judge, referenceQuestion } = station;

  return (
    <TabSection title="Judge" description={JUDGE_NOTE}>
      <PropertyList>
        {referenceQuestion !== null && (
          <Property label="Asks" slot="reference-question">
            {referenceQuestion}
          </Property>
        )}
        {judge && (
          <Property label="Passes when" slot="pass-share">
            {formatPassThreshold(judge.passThreshold)}
          </Property>
        )}
      </PropertyList>
      {nonEmpty(judgedBy) && (
        <p
          data-slot="judged-by"
          className="text-sm leading-5 text-muted-foreground"
        >
          {judgedBy}
        </p>
      )}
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
          <ExpandableText what="claims" size="tall">
            <JudgeClaims claims={judge.claims} />
          </ExpandableText>
        </AuthoredText>
      )}
    </TabSection>
  );
}
