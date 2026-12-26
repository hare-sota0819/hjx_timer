/** Where the workspace is kept. 'memory' means it will be gone when the page is. */
export type Storage = 'opfs' | 'indexeddb' | 'memory';
/** From the page to the worker. 'start' comes first, once. */
export type Request =
  | { type: 'start'; demo: boolean }
  | { type: 'command'; id: number; name: string; payload?: unknown }
  | { type: 'visible' }
  | { type: 'hidden' };
/** From the worker to the page. */
export type Reply =
  | { type: 'ready'; storage: Storage }
  | { type: 'failed'; reason: 'locked' | 'error'; message: string }
  | { type: 'result'; id: number; result: unknown }
  | { type: 'error'; id: number; message: string }
  | { type: 'event'; kind: 'state' | 'sound' | 'notice' | 'notify'; value: unknown };
