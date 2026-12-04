const DEFAULT_SEED = 20261203;

/** The fast-check seed: FC_SEED if set (must be an integer), otherwise the fixed default. */
export function seedFromEnv(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_SEED;
  if (!/^-?\d+$/.test(raw.trim())) throw new Error(`FC_SEED must be an integer, got ${JSON.stringify(raw)}`);
  return Number(raw);
}
