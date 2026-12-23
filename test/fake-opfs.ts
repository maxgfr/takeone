/** A small in-memory Origin Private File System: directories, files, move(). */
type Node = FakeDir | FakeFile;

export class FakeFile {
  readonly kind = "file";
  data: Blob = new Blob([]);
  lastModified = Date.now();
  failWrites = false;
  constructor(
    public name: string,
    public parent: FakeDir,
    public movable = true,
  ) {}
  async getFile(): Promise<File> {
    return new File([this.data], this.name, { lastModified: this.lastModified });
  }
  get move(): ((dir: FakeDir) => Promise<void>) | undefined {
    if (!this.movable) return undefined;
    return async (dir: FakeDir) => {
      this.parent.children.delete(this.name);
      this.parent = dir;
      dir.children.set(this.name, this);
    };
  }
  get createWritable() {
    return this.parent.readOnly ? undefined : () => this.open();
  }
  private async open() {
    if (this.parent.failOpen) throw new DOMException("full", "QuotaExceededError");
    const parts: Blob[] = [];
    return {
      write: async (b: Blob) => {
        if (this.failWrites) throw new DOMException("full", "QuotaExceededError");
        parts.push(b);
      },
      close: async () => {
        this.data = new Blob(parts);
      },
      abort: async () => {
        parts.length = 0;
      },
    };
  }
}

export class FakeDir {
  readonly kind = "directory";
  children = new Map<string, Node>();
  failOpen = false;
  /** Files are made and read, not written (an older Safari). */
  readOnly = false;
  constructor(public name: string) {}
  async getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<FakeDir> {
    const c = this.children.get(name);
    if (c instanceof FakeDir) return c;
    if (c || !o?.create) throw new DOMException(name, c ? "TypeMismatchError" : "NotFoundError");
    const d = new FakeDir(name);
    d.failOpen = this.failOpen;
    d.readOnly = this.readOnly;
    this.children.set(name, d);
    return d;
  }
  async getFileHandle(name: string, o?: { create?: boolean }): Promise<FakeFile> {
    const c = this.children.get(name);
    if (c instanceof FakeFile) return c;
    if (c || !o?.create) throw new DOMException(name, c ? "TypeMismatchError" : "NotFoundError");
    const f = new FakeFile(name, this);
    this.children.set(name, f);
    return f;
  }
  async removeEntry(name: string, o?: { recursive?: boolean }): Promise<void> {
    const c = this.children.get(name);
    if (!c) throw new DOMException(name, "NotFoundError");
    if (c instanceof FakeDir && c.children.size && !o?.recursive)
      throw new DOMException(name, "InvalidModificationError");
    this.children.delete(name);
  }
  async *keys() {
    for (const k of [...this.children.keys()]) yield k;
  }
  async *values() {
    for (const v of [...this.children.values()]) yield v;
  }
  async *entries() {
    for (const e of [...this.children.entries()]) yield e;
  }
}

let root = new FakeDir("");
const original = Object.getOwnPropertyDescriptor(globalThis.navigator, "storage");

/** An empty file system, until `removeOpfs`; returns its root. */
export function installOpfs(): FakeDir {
  root = new FakeDir("");
  Object.defineProperty(globalThis.navigator, "storage", {
    value: { getDirectory: async () => root },
    configurable: true,
  });
  return root;
}

export function removeOpfs(): void {
  if (original) Object.defineProperty(globalThis.navigator, "storage", original);
  else delete (globalThis.navigator as { storage?: unknown }).storage;
}

export async function put(path: string[], text: string, movable = true): Promise<FakeFile> {
  let d = root;
  for (const p of path.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
  const name = path.at(-1) ?? "";
  const f = new FakeFile(name, d, movable);
  f.data = new Blob([text]);
  d.children.set(name, f);
  return f;
}

export const at = (...path: string[]): Node | undefined =>
  path.reduce<Node | undefined>(
    (n, p) => (n instanceof FakeDir ? n.children.get(p) : undefined),
    root,
  );
