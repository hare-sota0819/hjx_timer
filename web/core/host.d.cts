export type HostEvent = 'state' | 'sound' | 'notice' | 'notify';
export type Host = {
  command(name: string, payload?: unknown): Promise<unknown>;
  snapshot(): unknown;
  tick(): void;
  close(): void;
};
export function createHost(options: {
  dbPath: string;
  now?: () => number;
  emit?: (kind: HostEvent, value: unknown) => void;
  keepRunning?: boolean;
  version?: string;
  seed?: (store: unknown) => void;
}): Host;
