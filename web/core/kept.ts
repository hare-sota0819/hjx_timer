// A small key-value shelf in IndexedDB: which storage this browser's workspace is in and, where
// OPFS is missing, the database file itself.
const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export type Kept = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
};
export async function openKept(): Promise<Kept> {
  const request = indexedDB.open('archive', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('kept');
  const db = await wait(request);
  return {
    get: (key) => wait(db.transaction('kept').objectStore('kept').get(key)),
    set: (key, value) =>
      new Promise((resolve, reject) => {
        const change = db.transaction('kept', 'readwrite');
        change.objectStore('kept').put(value, key);
        // Only a finished transaction is on disk.
        change.oncomplete = () => resolve();
        change.onabort = () => reject(change.error);
      }),
  };
}
