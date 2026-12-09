// The regression limit a comparison ran under: as the line writes it, or what the station's A/A noise allows on the tasks compared.
export type RegressionLimit =
  | { readonly kind: 'written'; readonly max: number }
  | {
      readonly kind: 'noise';
      readonly max: number;
      readonly tasks: number;
      readonly discordance: number;
    };

// Within the limit: at most its number of tasks regressed; none allows any.
export const withinLimit = (
  limit: RegressionLimit | null,
  regressions: number,
): boolean => limit === null || regressions <= limit.max;
