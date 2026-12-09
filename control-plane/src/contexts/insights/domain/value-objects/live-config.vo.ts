import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';

export class LiveConfig {
  private constructor(
    readonly fingerprint: ConfigFingerprint,
    readonly agentFingerprint: ConfigFingerprint,
  ) {}

  static of(input: {
    fingerprint: string;
    agentFingerprint: string;
  }): LiveConfig {
    return new LiveConfig(
      ConfigFingerprint.of(input.fingerprint),
      ConfigFingerprint.of(input.agentFingerprint),
    );
  }

  ran(record: RunFact): boolean {
    const { fingerprint, agentFingerprint } = record.end;

    return agentFingerprint !== null
      ? agentFingerprint === this.agentFingerprint
      : fingerprint === this.fingerprint;
  }

  ranAny(records: readonly RunFact[]): boolean {
    return records.some((each) => this.ran(each));
  }
}
