/** A subscriber left its work halfway because the process is about to end. Its delivery is neither done nor failed: it is due again after the given time. */
export class LeftAtStopError extends Error {
  constructor(readonly againAfterMs = 0) {
    super('Left halfway because the process is about to end');
    this.name = 'LeftAtStopError';
  }
}
