/** An IndexedDB in memory: as much of it as src/model/store.ts uses, which keeps its connection. */
const stores = { projects: new Map<string, unknown>(), media: new Map<string, unknown>() };
type Name = keyof typeof stores;

interface Range {
  from: string;
  to: string;
}

/** What is stored, by key. */
export function storedIn(name: Name): Map<string, unknown> {
  return stores[name];
}

export function resetIdb(): void {
  stores.projects.clear();
  stores.media.clear();
}

function request<T>(run: () => T) {
  const req = {
    result: undefined as T | undefined,
    error: null as unknown,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
  };
  queueMicrotask(() => {
    try {
      req.result = run();
    } catch (err) {
      req.error = err;
      req.onerror?.();
      return;
    }
    req.onsuccess?.();
  });
  return req;
}

function objectStore(name: Name) {
  const all = stores[name];
  return {
    get: (key: string) => request(() => all.get(key)),
    getAll: () => request(() => [...all.values()]),
    getAllKeys: () => request(() => [...all.keys()]),
    put: (value: unknown, key?: string) =>
      request(() => void all.set(key ?? String((value as { id: string }).id), value)),
    delete: (key: string | Range) =>
      request(() => {
        if (typeof key === "string") all.delete(key);
        else for (const k of [...all.keys()]) if (k >= key.from && k <= key.to) all.delete(k);
      }),
  };
}

Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  value: { open: () => request(() => ({ transaction: () => ({ objectStore }) })) },
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  configurable: true,
  value: { bound: (from: string, to: string): Range => ({ from, to }) },
});
