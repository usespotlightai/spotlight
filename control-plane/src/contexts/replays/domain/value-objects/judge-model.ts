// A model and effort a judge session runs on; null leaves the harness to choose.
export interface JudgeModel {
  readonly model: string | null;
  readonly effort: string | null;
}

/**
 * The one place the replay judge's model is set: by the harness of the run it
 * judges, the model and effort every replay judge session runs on, seed,
 * candidate and calibration alike. It is fixed and strong, so the model of a
 * judged run never sets how strictly it is judged. A harness not named here
 * judges on its default model.
 */
export const JUDGE_MODELS: Readonly<Record<string, JudgeModel>> = {
  'claude-code': { model: 'opus', effort: 'high' },
};

// Who judges, as the scoring hash and rubric version take it, so readings judged by another model are never mixed with these.
export const JUDGE_IDENTITY = JSON.stringify(JUDGE_MODELS);
