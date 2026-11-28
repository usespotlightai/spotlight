import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';

export class PlannedHookDocument {
  private constructor(readonly fields: Readonly<Record<string, unknown>>) {}

  static of(
    key: string,
    fields: Readonly<Record<string, unknown>>,
  ): PlannedHookDocument {
    if (fields.key !== key) {
      throw new InvalidCandidateError(
        `must plan the definition of hook ${key} under its own key`,
      );
    }

    return new PlannedHookDocument(structuredClone(fields));
  }
}
