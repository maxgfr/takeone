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
  failing = false;
}

let failing = false;
/** Writes are taken, then their transaction fails at the end, as on a full disk. */
export function failCommits(on: boolean): void {
  failing = on;
}

/** A transaction: it ends once its last request has been answered. */
function transaction(name: Name) {
  const before = new Map(stores[name]);
  let pending = 0;
  let wrote = false;
  const tx = {
    error: null as unknown,
    oncomplete: null as (() => void) | null,
    onabort: null as (() => void) | null,
    objectStore: () => objectStore(name, tx),
    track<T>(run: () => T, write: boolean) {
      pending++;
      wrote ||= write;
      return request(run, () =>
        setTimeout(() => {
          if (--pending > 0) return;
          if (!wrote || !failing) return tx.oncomplete?.();
          stores[name].clear();
          for (const [k, v] of before) stores[name].set(k, v);
          tx.error = new DOMException("full", "QuotaExceededError");
          tx.onabort?.();
        }),
      );
    },
  };
  return tx;
}

function request<T>(run: () => T, end?: () => void) {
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
    } finally {
      end?.();
    }
    req.onsuccess?.();
  });
  return req;
}

function objectStore(name: Name, tx: ReturnType<typeof transaction>) {
  const all = stores[name];
  return {
    transaction: tx,
    get: (key: string) => tx.track(() => all.get(key), false),
    getAll: () => tx.track(() => [...all.values()], false),
    getAllKeys: () => tx.track(() => [...all.keys()], false),
    put: (value: unknown, key?: string) =>
      tx.track(() => void all.set(key ?? String((value as { id: string }).id), value), true),
    delete: (key: string | Range) =>
      tx.track(() => {
        if (typeof key === "string") all.delete(key);
        else for (const k of [...all.keys()]) if (k >= key.from && k <= key.to) all.delete(k);
      }, true),
  };
}

Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  value: { open: () => request(() => ({ transaction })) },
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  configurable: true,
  value: { bound: (from: string, to: string): Range => ({ from, to }) },
});
