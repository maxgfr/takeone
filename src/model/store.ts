/**
 * Storage on this device. A project's JSON lives in IndexedDB and is rewritten
 * on every edit; its media (minutes of video) live in the Origin Private File
 * System, written chunk by chunk while recording so a long take never sits in
 * memory, under `takeone/projects/<id>/<key>`. A file being recorded is a row
 * of parts (`<key>`, `<key>.1`, `<key>.2`…), each closed after a few seconds: a
 * file is only on disk once closed, so a full disk or a closed tab costs the
 * last seconds, not the take. Without OPFS, media fall back to IndexedDB blobs.
 *
 * The old address (on maxgfr.github.io) shared its origin, its OPFS root and its
 * quota with other sites: our files live under a `takeone` directory, and a take
 * that cannot be kept is deleted rather than left to fill the disk.
 */
import { type Project, parseProject, withStoredTakes } from "./project";

const DB_NAME = "takeone";
const DB_VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("projects"))
        db.createObjectStore("projects", { keyPath: "id" });
      if (!db.objectStoreNames.contains("media")) db.createObjectStore("media");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("IndexedDB is not available"));
    };
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Waits until what a transaction wrote is really kept: a request may succeed and the transaction
 * still fail at the end (a full disk).
 */
function kept(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The browser could not store it."));
  });
}

async function store(name: "projects" | "media", mode: IDBTransactionMode = "readonly") {
  return (await openDb()).transaction(name, mode).objectStore(name);
}

// --- Projects ---------------------------------------------------------------

/**
 * Saves a project, with the takes another tab added to it meanwhile; returns what was saved. What
 * is stored under its id but cannot be read (a newer version saved it) is never replaced, and with
 * `opened` (it came from the storage) one deleted since is not brought back.
 */
export async function saveProject(p: Project, opened = false): Promise<Project> {
  const projects = await store("projects", "readwrite");
  const raw: unknown = await done(projects.get(p.id));
  if (raw === undefined && opened) throw new Error("This video was deleted in another tab.");
  const stored = raw === undefined ? null : parseProject(raw);
  if (stored && !stored.ok)
    throw new Error("Another version of takeone saved this video. Reload the page to open it.");
  const next = { ...(stored ? withStoredTakes(p, stored.project) : p), updatedAt: Date.now() };
  projects.put(next);
  await kept(projects.transaction);
  return next;
}

export async function getProject(id: string): Promise<Project | null> {
  const raw = await done((await store("projects")).get(id));
  if (!raw) return null;
  const res = parseProject(raw);
  return res.ok ? res.project : null;
}

/** Every project, the most recently edited first. */
export async function listProjects(): Promise<Project[]> {
  const all = (await done((await store("projects")).getAll())) as unknown[];
  return all
    .flatMap((raw) => {
      const res = parseProject(raw);
      return res.ok ? [res.project] : [];
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The id of every project stored, the ones this version cannot read included. */
async function projectIds(): Promise<string[]> {
  return (await done((await store("projects")).getAllKeys())).map(String);
}

export async function deleteProject(id: string): Promise<void> {
  await done((await store("projects", "readwrite")).delete(id));
  await done((await store("media", "readwrite")).delete(IDBKeyRange.bound(`${id}:`, `${id}:￿`)));
  await (await projectsDir(false))?.removeEntry(id, { recursive: true }).catch(() => undefined);
  const legacy = await legacyProjectsDir();
  const dir = await legacyProjectDir(id);
  if (!legacy || !dir) return;
  for (const f of await ownFiles(dir)) await dir.removeEntry(f.name).catch(() => undefined);
  await removeEmpty(legacy, id);
}

// --- Media --------------------------------------------------------------------

async function opfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await navigator.storage?.getDirectory?.()) ?? null;
  } catch {
    return null;
  }
}

const OPFS_DIR = "takeone";

/** `takeone/projects`, where every project's media lives. */
async function projectsDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await opfsRoot();
    const own = await root?.getDirectoryHandle(OPFS_DIR, { create });
    return (await own?.getDirectoryHandle("projects", { create })) ?? null;
  } catch {
    return null;
  }
}

async function projectDir(id: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await (await projectsDir(create))?.getDirectoryHandle(id, { create })) ?? null;
  } catch {
    return null;
  }
}

/**
 * Where media were kept before: `projects/` at the OPFS root, a name any site
 * of the origin may use. Only the folders of our own projects are read there.
 */
async function legacyProjectsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await (await opfsRoot())?.getDirectoryHandle("projects")) ?? null;
  } catch {
    return null;
  }
}

async function legacyProjectDir(id: string): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await (await legacyProjectsDir())?.getDirectoryHandle(id)) ?? null;
  } catch {
    return null;
  }
}

/**
 * The names of our media, as they have always been: `c…-screen`, `-camera`, `-mic`, `-poster` and
 * `-take`, `vo…`, each with its seekable copy (`-r`) and its parts (`.1`, `.2`…).
 */
const OWN_FILE = /^(c[0-9a-z]+-(screen|camera|mic|poster|take)|vo[0-9a-z]+)(-r)?(\.\d+)?$/;

/** Our files in a folder outside `takeone/`: another site may keep its own under the same name. */
async function ownFiles(dir: FileSystemDirectoryHandle): Promise<FileSystemFileHandle[]> {
  const files: FileSystemFileHandle[] = [];
  for await (const entry of dir.values())
    if (entry.kind === "file" && OWN_FILE.test(entry.name))
      files.push(entry as FileSystemFileHandle);
  return files;
}

/** Removes a folder once nothing is left in it. */
async function removeEmpty(parent: FileSystemDirectoryHandle, name: string): Promise<void> {
  try {
    for await (const _ of (await parent.getDirectoryHandle(name)).keys()) return;
    await parent.removeEntry(name);
  } catch {
    // Not there, or in use: left as it is.
  }
}

type Movable = FileSystemFileHandle & {
  move?: (dir: FileSystemDirectoryHandle) => Promise<void>;
};

/**
 * Moves our projects' media from `projects/<id>` to `takeone/projects/<id>`,
 * idempotent. Moves only (no copy: minutes of video, on a disk that may be
 * full); a file that cannot move (no `move()`, open in another tab) stays where
 * it is and is still read from there. Folders and files of other sites, and
 * `projects/` itself, are left alone.
 */
export async function migrateMedia(ids?: readonly string[]): Promise<void> {
  const legacy = await legacyProjectsDir();
  if (!legacy) return;
  const known = ids ?? (await listProjects()).map((p) => p.id);
  for (const id of known) {
    const from = await legacyProjectDir(id);
    if (!from) continue;
    const to = await projectDir(id, true);
    if (!to) return;
    for (const file of (await ownFiles(from)) as Movable[])
      await file.move?.(to).catch(() => undefined);
    await removeEmpty(legacy, id);
  }
}

/**
 * Removes the media folders of projects that no longer exist. Only folders
 * untouched for a day, so a take being recorded in another tab is never removed;
 * a project this version cannot read keeps its media, and so does a take still
 * to recover (its note is there).
 */
export async function sweepOrphanMedia(ids?: readonly string[], now = Date.now()): Promise<void> {
  const projects = await projectsDir(false);
  if (!projects) return;
  const known = new Set(ids ?? (await projectIds()));
  const dirs: [string, FileSystemHandle][] = [];
  for await (const pair of projects.entries()) dirs.push(pair);
  for (const [id, entry] of dirs) {
    if (known.has(id) || entry.kind !== "directory") continue;
    let newest = 0;
    let toRecover = false;
    try {
      for await (const f of (entry as FileSystemDirectoryHandle).values()) {
        toRecover ||= f.name.endsWith(TAKE_NOTE);
        if (f.kind === "file")
          newest = Math.max(newest, (await (f as FileSystemFileHandle).getFile()).lastModified);
      }
    } catch {
      continue;
    }
    if (!toRecover && now - newest > ORPHAN_AGE_MS)
      await projects.removeEntry(id, { recursive: true }).catch(() => undefined);
  }
}

/**
 * Removes the voice-over files no take plays any more (recorded over since, or left by a tab that
 * closed), from the same age on.
 */
export async function sweepVoiceovers(now = Date.now()): Promise<void> {
  for (const p of await listProjects()) {
    const dir = await projectDir(p.id, false);
    if (!dir) continue;
    const used = new Set(p.clips.flatMap((c) => (c.voiceover?.pieces ?? []).map((x) => x.key)));
    for (const f of await ownFiles(dir)) {
      if (!f.name.startsWith("vo") || used.has(f.name.replace(/\.\d+$/, ""))) continue;
      if (now - (await f.getFile()).lastModified > ORPHAN_AGE_MS)
        await dir.removeEntry(f.name).catch(() => undefined);
    }
  }
}

/** What the key of a take's note ends with (see capture/recover). */
export const TAKE_NOTE = "-take";
const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

type Writable = FileSystemFileHandle & {
  createWritable?: () => Promise<FileSystemWritableFileStream>;
};

/**
 * A file of `dir`, made if it is not there, opened for writing; null where the browser only reads
 * them (older Safari). The empty file it made does not stay when it cannot be written.
 */
async function openFile(
  dir: FileSystemDirectoryHandle | null,
  name: string,
): Promise<FileSystemWritableFileStream | null> {
  const handle = (await dir?.getFileHandle(name, { create: true })) as Writable | undefined;
  if (!handle) return null;
  let stream: FileSystemWritableFileStream | null = null;
  try {
    stream = (await handle.createWritable?.()) ?? null;
    return stream;
  } finally {
    if (!stream && (await handle.getFile().catch(() => null))?.size === 0)
      await dir?.removeEntry(name).catch(() => undefined);
  }
}

/**
 * Appends chunks to one media file as they arrive; `close` resolves once it is all on disk, or
 * rejects when some of it is not (what was `saved` before stays there).
 */
export interface MediaWriter {
  /** Bytes on disk for good, whatever happens next. */
  readonly saved: number;
  write(chunk: Blob): Promise<void>;
  close(type: string): Promise<void>;
  abort(): Promise<void>;
}

/** Chunks (a second each, while recording) in a part of a file. */
const PART_CHUNKS = 5;
const partName = (key: string, i: number) => (i === 0 ? key : `${key}.${i}`);

export async function mediaWriter(projectId: string, key: string): Promise<MediaWriter> {
  const dir = await projectDir(projectId, true);
  let part = 0;
  const open = () => openFile(dir, partName(key, part));
  let stream = await open();
  if (stream) {
    // Writes are queued: MediaRecorder hands chunks faster than a disk may take them.
    let queue = Promise.resolve();
    let saved = 0;
    let bytes = 0;
    let chunks = 0;
    const closePart = async () => {
      await stream?.close();
      stream = null;
      saved += bytes;
      bytes = 0;
      chunks = 0;
      part++;
    };
    const append = async (chunk: Blob) => {
      stream ??= await open();
      await stream?.write(chunk);
      bytes += chunk.size;
      if (++chunks >= PART_CHUNKS) await closePart();
    };
    // Full or failed: let go of the part rather than keep it locked, and leave no empty file.
    const drop = async () => {
      if (!stream) return;
      await stream.abort().catch(() => undefined);
      stream = null;
      await dir?.removeEntry(partName(key, part)).catch(() => undefined);
    };
    return {
      get saved() {
        return saved;
      },
      write: (chunk) => (queue = queue.then(() => append(chunk))),
      close: async () => {
        try {
          await queue;
          if (stream) await closePart();
        } catch (err) {
          await drop();
          throw err;
        }
      },
      abort: async () => {
        await queue.catch(() => undefined);
        await drop();
      },
    };
  }
  // No writable OPFS (older Safari): keep the chunks, store one blob at the end.
  const chunks: Blob[] = [];
  let saved = 0;
  return {
    get saved() {
      return saved;
    },
    write: async (chunk) => {
      chunks.push(chunk);
    },
    close: async (type) => {
      const blob = new Blob(chunks, { type });
      await putMedia(projectId, key, blob);
      saved = blob.size;
    },
    abort: async () => {
      chunks.length = 0;
    },
  };
}

export async function putMedia(projectId: string, key: string, blob: Blob): Promise<void> {
  const dir = await projectDir(projectId, true);
  const w = await openFile(dir, key);
  if (w) {
    try {
      await w.write(blob);
      await w.close();
    } catch (err) {
      await w.abort().catch(() => undefined);
      await dir?.removeEntry(key).catch(() => undefined);
      throw err;
    }
    return;
  }
  const media = await store("media", "readwrite");
  media.put(blob, `${projectId}:${key}`);
  await kept(media.transaction);
}

/** A media file, typed: OPFS files carry no type of their own. */
export async function getMedia(projectId: string, key: string, type = ""): Promise<Blob | null> {
  const dirs = [await projectDir(projectId, false), await legacyProjectDir(projectId)];
  /** A part, where it is: some may have moved from the old place and others not. */
  const partAt = async (i: number): Promise<File | null> => {
    let empty: File | null = null;
    for (const dir of dirs) {
      try {
        const file = await (await dir?.getFileHandle(partName(key, i)))?.getFile();
        if (file?.size) return file;
        empty ??= file ?? null;
      } catch (err) {
        // Not there: maybe in the old place, or in IndexedDB.
        if (i > 0 && (err as Error).name !== "NotFoundError") throw err;
      }
    }
    return empty;
  };
  const parts: File[] = [];
  for (let part = await partAt(0); part; part = await partAt(parts.length)) parts.push(part);
  const file = parts[0];
  if (file && (parts.length > 1 || file.size > 0))
    return parts.length > 1 || (type && file.type !== type) ? new Blob(parts, { type }) : file;
  // An empty file is what a browser that cannot write files left there: the media are in IndexedDB.
  const blob = (await done((await store("media")).get(`${projectId}:${key}`))) as Blob | undefined;
  return blob ?? file ?? null;
}

/** Every media file whose key ends with `suffix`, in any project's folder or in IndexedDB. */
export async function mediaKeys(suffix: string): Promise<{ projectId: string; key: string }[]> {
  const out: { projectId: string; key: string }[] = [];
  const projects = await projectsDir(false);
  if (projects)
    for await (const [projectId, entry] of projects.entries()) {
      if (entry.kind !== "directory") continue;
      for await (const key of (entry as FileSystemDirectoryHandle).keys())
        if (key.endsWith(suffix)) out.push({ projectId, key });
    }
  for (const id of await done((await store("media")).getAllKeys())) {
    const [projectId = "", key = ""] = String(id).split(":");
    if (key.endsWith(suffix) && !out.some((x) => x.projectId === projectId && x.key === key))
      out.push({ projectId, key });
  }
  return out;
}

export async function deleteMedia(projectId: string, key: string): Promise<void> {
  const dirs = [await projectDir(projectId, false), await legacyProjectDir(projectId)];
  const remove = async (dir: FileSystemDirectoryHandle | null, name: string) => {
    if (!dir) return false;
    return dir.removeEntry(name).then(
      () => true,
      () => false,
    );
  };
  // Until neither has the next part.
  for (let i = 0; ; i++) {
    const gone = await Promise.all(dirs.map((dir) => remove(dir, partName(key, i))));
    if (!gone.includes(true)) break;
  }
  await done((await store("media", "readwrite")).delete(`${projectId}:${key}`));
}

/**
 * Asks the browser to keep this site's storage when the disk runs low: recordings have no other
 * copy. Asked once a take is kept, when the reason is plain.
 */
export async function keepStorage(): Promise<void> {
  if (!(await navigator.storage?.persisted?.())) await navigator.storage?.persist?.();
}

/** Bytes used and available for this site, when the browser says. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  const e = await navigator.storage?.estimate?.();
  return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null;
}
