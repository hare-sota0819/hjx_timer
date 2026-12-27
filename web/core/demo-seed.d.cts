export function seedDemo(store: unknown): void;
/** Made-up workspaces by name, for `?seed=`: the demo day, a crowded day, a day with nothing in it. */
export const SEEDS: Record<string, ((store: unknown) => void) | undefined>;
