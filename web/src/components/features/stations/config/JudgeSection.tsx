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

export function JudgeSection({ station }: { station: StationResponseDto }) {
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
