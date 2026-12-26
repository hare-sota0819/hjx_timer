// The one thing the shared code asks of Node's global Buffer: how long a text is in UTF-8.
const encoder = new TextEncoder();
(globalThis as { Buffer?: unknown }).Buffer ??= {
  byteLength: (text: string) => encoder.encode(text).length,
};
export {};
