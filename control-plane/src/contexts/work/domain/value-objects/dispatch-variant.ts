export const VARIANT_ARMS = ['live', 'variant'] as const;

export type VariantArm = (typeof VARIANT_ARMS)[number];

// A task run ordered while its station ran a variant: which variant, and whether the run got it or the station's own config.
export interface DispatchVariant {
  readonly id: string;
  readonly arm: VariantArm;
}

const HASH_SPACE = 0x1_0000_0000;

// The arm a task takes, the same for every run of the task, so its rounds and resumes stay on one config.
export const armOf = (
  variant: { readonly id: string; readonly share: number },
  taskId: string,
  sha256: (text: string) => string,
): VariantArm =>
  Number.parseInt(sha256(`${variant.id}:${taskId}`).slice(0, 8), 16) /
    HASH_SPACE <
  variant.share
    ? 'variant'
    : 'live';
