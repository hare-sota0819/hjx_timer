import { useEffect, useRef, useState } from 'react';

// What was typed into a form is kept on this computer until it is saved, so closing the window by
// mistake, or the app going away, does not lose it. A draft is dropped after a week.
const PREFIX = 'archive:draft:',
  KEEP = 7 * 86400000;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Stored<T> = { savedAt: number; base: T; value: T };
function read<T extends object>(key: string, initial: T): T | null {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFIX + key) || 'null') as Stored<T> | null;
    if (!stored || Date.now() - stored.savedAt > KEEP) return null;
    const { base, value } = stored;
    const fields = Object.keys(initial) as (keyof T)[];
    // A draft from another version of the form cannot be trusted field by field.
    if (
      !base ||
      !value ||
      fields.some(
        (field) =>
          typeof value[field] !== typeof initial[field] ||
          Array.isArray(value[field]) !== Array.isArray(initial[field]),
      )
    )
      return null;
    // Only what was changed in the draft comes back; everything else is as it is saved now.
    const merged = { ...initial };
    for (const field of fields) if (!same(value[field], base[field])) merged[field] = value[field];
    return same(merged, initial) ? null : merged;
  } catch {
    return null;
  }
}
// Drafts nobody came back for, e.g. of a task that was deleted, are cleared out when the app starts.
try {
  for (const key of Object.keys(localStorage))
    if (key.startsWith(PREFIX)) {
      const stored = JSON.parse(localStorage.getItem(key) || 'null') as Stored<object> | null;
      if (!stored || Date.now() - stored.savedAt > KEEP) localStorage.removeItem(key);
    }
} catch {
  /* nothing to clear */
}
/** Throws every kept draft away: what was typed for one space is not the next one's. */
export function forgetDrafts() {
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
  } catch {
    /* nothing to clear */
  }
}
function forget(key: string) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* storage is unavailable; there is nothing to remove */
  }
}

/**
 * A form's fields, kept as a draft under `key` while they differ from `initial`.
 * `restored` is true when the form opened with an earlier draft in it.
 */
export function useDraft<T extends object>(key: string, initial: T) {
  const base = useRef(initial).current;
  const [found] = useState(() => read(key, base));
  const [value, setValue] = useState<T>(found ?? base),
    [restored, setRestored] = useState(!!found);
  const done = useRef(false);
  const dirty = !same(value, base);
  useEffect(() => {
    if (done.current) return;
    if (!dirty) {
      forget(key);
      return;
    }
    try {
      localStorage.setItem(
        PREFIX + key,
        JSON.stringify({ savedAt: Date.now(), base, value } satisfies Stored<T>),
      );
    } catch {
      /* a full or blocked storage only costs the draft */
    }
  }, [value]);
  return {
    value,
    set: (patch: Partial<T>) => setValue((old) => ({ ...old, ...patch })),
    dirty,
    restored,
    /** Throws the draft away and shows what is saved. */
    reset: () => {
      setValue(base);
      setRestored(false);
    },
    /** Call once the form has been saved: the draft has served its purpose. */
    clear: () => {
      done.current = true;
      forget(key);
    },
  };
}
