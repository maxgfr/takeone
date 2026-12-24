/**
 * The open project: one signal, edits saved shortly after they happen, and an
 * undo history. The history keeps the edit only (cuts, layouts, zooms, blurs,
 * style, order of the takes, texts), not the takes' recorded data, so a
 * hundred steps of undo stay small; a step that corrected transcripts (the
 * AI's) keeps those.
 */
import { batch, computed, signal } from "@preact/signals";
import { outputDuration, type Segment, segmentsOf } from "../../edit/timeline";
import {
  type Clip,
  type ClipTranscript,
  type Project,
  withStoredTakes,
  withTranscript,
} from "../../model/project";
import { getMedia, getProject, saveProject } from "../../model/store";

export const project = signal<Project | null>(null);
export const saveError = signal<string | null>(null);

/** What a selection in the editor points at. */
export type Selection =
  | { kind: "zoom"; id: string }
  | { kind: "layout"; id: string }
  | { kind: "blur"; id: string }
  | { kind: "cut"; id: string }
  | null;
export const selection = signal<Selection>(null);

export const segments = computed<Segment[]>(() => (project.value ? segmentsOf(project.value) : []));
export const duration = computed(() => outputDuration(segments.value));

type Edit = Omit<Project, "clips"> & { order: string[] };

function editOf(p: Project): Edit {
  const { clips, ...rest } = p;
  return { ...rest, order: clips.map((c) => c.id) };
}

function withEdit(p: Project, e: Edit): Project {
  const { order, ...rest } = e;
  const byId = new Map(p.clips.map((c) => [c.id, c]));
  // A take that arrived since that step (recorded in another tab) stays, at the end.
  const clips = [...new Set([...order, ...byId.keys()])].flatMap((id) => {
    const c = byId.get(id);
    return c ? [c] : [];
  });
  // So do its zooms, which that step does not know.
  const zooms = [...e.zooms, ...p.zooms.filter((z) => !order.includes(z.clip))];
  return { ...rest, clips, zooms };
}

/** A take's transcript as a step changed it. */
interface TextChange {
  clip: string;
  of: "take" | "over";
  before: ClipTranscript | null;
  after: ClipTranscript | null;
}

const textOf = (c: Clip, of: "take" | "over") =>
  (of === "take" ? c.takeTranscript : c.voiceover?.transcript) ?? null;

function textChanges(from: Project, to: Project): TextChange[] {
  return to.clips.flatMap((c) => {
    const was = from.clips.find((x) => x.id === c.id);
    if (!was || was === c) return [];
    return (["take", "over"] as const).flatMap((of) => {
      const [before, after] = [textOf(was, of), textOf(c, of)];
      return before === after ? [] : [{ clip: c.id, of, before, after }];
    });
  });
}

/** Puts the transcripts of a step back; one changed again since (a word fixed by hand) stays. */
function withTexts(p: Project, texts: readonly TextChange[], to: "before" | "after"): Project {
  if (!texts.length) return p;
  const from = to === "before" ? "after" : "before";
  const clips = p.clips.map((c) =>
    texts.reduce(
      (x, t) =>
        t.clip === x.id && textOf(x, t.of) === t[from] ? withTranscript(x, t.of, t[to]) : x,
      c,
    ),
  );
  return { ...p, clips };
}

/** The edit on the other side of a step, and the transcripts the step changed. */
interface Step {
  edit: Edit;
  texts: readonly TextChange[];
}

const undoStack: Step[] = [];
const redoStack: Step[] = [];
export const history = signal({ undo: 0, redo: 0 });
let lastAt = 0;
let lastTag = "";

/** The project as it was last read or saved: while it is the one open, there is nothing to save. */
let clean: Project | null = null;
/** When it was saved. */
let cleanAt = 0;

function setClean(p: Project | null, at = 0): void {
  clean = p;
  cleanAt = at;
}

function clearHistory(): void {
  undoStack.length = 0;
  redoStack.length = 0;
  history.value = { undo: 0, redo: 0 };
}

const urls = new Map<string, string>();

export async function openProject(id: string): Promise<boolean> {
  if (project.value?.id === id) return true;
  closeProject();
  const p = await getProject(id);
  setClean(p, p?.updatedAt);
  saveError.value = null;
  project.value = p;
  return p !== null;
}

export function closeProject(): void {
  void flushSave();
  project.value = null;
  selection.value = null;
  clearHistory();
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
}

/** An object URL for one of the open project's media files. */
export async function mediaUrl(key: string, type: string): Promise<string> {
  const p = project.value;
  if (!p) return "";
  const cached = urls.get(key);
  if (cached) return cached;
  const blob = await getMedia(p.id, key, type.split(";")[0]);
  if (!blob) return "";
  const url = URL.createObjectURL(blob);
  urls.set(key, url);
  return url;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSave(), 500);
}

export async function flushSave(): Promise<void> {
  clearTimeout(saveTimer);
  const p = project.value;
  // Unchanged here: saving it would undo what another tab saved since.
  if (!p || p === clean) return;
  try {
    const saved = await saveProject(p, true);
    saveError.value = null;
    // A take recorded in another tab came with it.
    const now = project.value;
    if (now?.id === saved.id) {
      const next = withStoredTakes(now, saved);
      if (now === p) setClean(next, saved.updatedAt);
      if (next !== now) project.value = next;
    }
  } catch (err) {
    saveError.value = err instanceof Error ? err.message : "Could not save";
  }
}

/** Takes up what another tab saved since, unless this one has edits of its own to save. */
export async function refreshProject(): Promise<void> {
  const p = project.value;
  if (!p || p !== clean) return;
  const stored = await getProject(p.id).catch(() => null);
  if (!stored || stored.updatedAt === cleanAt || project.value !== p) return;
  setClean(stored, stored.updatedAt);
  batch(() => {
    // The steps kept here know nothing of those edits: undoing one would drop them.
    clearHistory();
    selection.value = null;
    project.value = stored;
  });
}

if (typeof document !== "undefined") {
  // The last edits are not left to the timer when the page goes to the background or closes.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushSave();
    else void refreshProject();
  });
  window.addEventListener("focus", () => void refreshProject());
}

/**
 * Changes the project. Edits with the same `tag` within a second merge into one undo step, so
 * dragging a slider or typing a title is undone at once.
 */
export function update(fn: (p: Project) => Project, tag = ""): void {
  const p = project.value;
  if (!p) return;
  const now = Date.now();
  const next = fn(p);
  const texts = textChanges(p, next);
  if (!tag || tag !== lastTag || now - lastAt > 1000 || texts.length) {
    undoStack.push({ edit: editOf(p), texts });
    if (undoStack.length > 150) undoStack.shift();
  }
  lastAt = now;
  lastTag = tag;
  redoStack.length = 0;
  history.value = { undo: undoStack.length, redo: 0 };
  project.value = next;
  scheduleSave();
}

const withClip = (p: Project, id: string, fn: (c: Clip) => Clip): Project => ({
  ...p,
  clips: p.clips.map((c) => (c.id === id ? fn(c) : c)),
});

/** Changes a take's recorded data (its transcript, say): saved, but not an undo step. */
export function updateClip(id: string, fn: (c: Clip) => Clip): void {
  const p = project.value;
  if (!p) return;
  project.value = withClip(p, id, fn);
  scheduleSave();
}

/**
 * What took a while to come (an answer of the AI, a transcript) goes to the project it was asked
 * for: with `here` if that one is open, else where it is stored. Resolves with the project as
 * changed, null when it is gone.
 */
async function reach(
  id: string,
  here: () => void,
  fn: (p: Project) => Project,
): Promise<Project | null> {
  const open = () => project.value?.id === id;
  // A tab in the background: another one may have edited the video since.
  if (open()) await refreshProject();
  const stored = open() ? null : await getProject(id);
  if (open()) {
    here();
    return project.value;
  }
  if (!stored) return null;
  const saved = await saveProject(fn(stored), true);
  // Opened again meanwhile, as it was before.
  await refreshProject();
  return saved;
}

/** `update` for the project `id`, which may not be the one open any more. */
export function updateProject(id: string, fn: (p: Project) => Project): Promise<Project | null> {
  return reach(id, () => update(fn), fn);
}

/** `updateClip` for a take of the project `id`, which may not be the one open any more. */
export function updateClipOf(
  id: string,
  clip: string,
  fn: (c: Clip) => Clip,
): Promise<Project | null> {
  return reach(
    id,
    () => updateClip(clip, fn),
    (p) => withClip(p, clip, fn),
  );
}

export function undo(): void {
  const p = project.value;
  const prev = undoStack.pop();
  if (!p || !prev) return;
  redoStack.push({ edit: editOf(p), texts: prev.texts });
  lastTag = "";
  batch(() => {
    history.value = { undo: undoStack.length, redo: redoStack.length };
    project.value = withTexts(withEdit(p, prev.edit), prev.texts, "before");
  });
  scheduleSave();
}

export function redo(): void {
  const p = project.value;
  const next = redoStack.pop();
  if (!p || !next) return;
  undoStack.push({ edit: editOf(p), texts: next.texts });
  lastTag = "";
  batch(() => {
    history.value = { undo: undoStack.length, redo: redoStack.length };
    project.value = withTexts(withEdit(p, next.edit), next.texts, "after");
  });
  scheduleSave();
}
