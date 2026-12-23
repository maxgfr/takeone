/**
 * A take that is not kept yet: while it records, a note beside its files says
 * what they are (which source, when each started, the video's name), and a lock
 * says the tab is still at it. A tab that closed, crashed or ran out of room
 * leaves the files and the note; the next visit makes a take of them. Only the
 * last seconds, and the zooms suggested from the screen's changes, are missing.
 */
import {
  type Clip,
  emptyProject,
  type Media,
  type Project,
  parseProject,
  type Zoom,
} from "../model/project";
import {
  deleteMedia,
  getMedia,
  getProject,
  mediaKeys,
  putMedia,
  saveProject,
  TAKE_NOTE,
} from "../model/store";
import { fileSeconds, finalizeMedia } from "./finalize";

const lockName = (clipId: string) => `takeone-take-${clipId}`;

/** Every file a take may have on disk: the recorded ones, their seekable copies, the still, the note. */
export function takeFiles(clip: Pick<Clip, "id" | "screen" | "camera" | "mic">): string[] {
  const media = [clip.screen, clip.camera, clip.mic].flatMap((m) =>
    m ? [m.key, `${m.key}-r`] : [],
  );
  return [...media, `${clip.id}-poster`, `${clip.id}${TAKE_NOTE}`];
}

/** Writes the note of a take being recorded; best effort, the take does not wait for it. */
export async function noteTake(projectId: string, title: string, clip: Clip): Promise<void> {
  const note = new Blob([JSON.stringify({ title, clip })], { type: "application/json" });
  await putMedia(projectId, `${clip.id}${TAKE_NOTE}`, note);
}

/** The take is kept: nothing to recover. */
export async function forgetNote(projectId: string, clipId: string): Promise<void> {
  await deleteMedia(projectId, `${clipId}${TAKE_NOTE}`);
}

/** Says this tab has the take in hand, until the function returned is called or the tab closes. */
export function holdTake(clipId: string): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  void navigator.locks?.request(lockName(clipId), () => held).catch(() => undefined);
  return release;
}

/** The take with the lengths its files really have, for one that did not end as it should. */
export async function measured(projectId: string, clip: Clip): Promise<Clip> {
  const real = async (m: Media | null) =>
    m ? { ...m, duration: (await fileSeconds(projectId, m)) || m.duration } : null;
  const [screen, camera, mic] = await Promise.all([
    real(clip.screen),
    real(clip.camera),
    real(clip.mic),
  ]);
  const ends = [screen, camera].flatMap((m) => (m ? [m.offset + m.duration] : []));
  return { ...clip, screen, camera, mic, duration: Math.max(0, ...ends) };
}

/** Adds a take to its project, made if it does not exist yet. */
export async function addTake(
  projectId: string,
  title: string,
  clip: Clip,
  zooms: readonly Zoom[],
): Promise<Project> {
  // The take's files were written under this id: a new project takes it.
  const p = (await getProject(projectId)) ?? { ...emptyProject(title), id: projectId };
  return saveProject({ ...p, clips: [...p.clips, clip], zooms: [...p.zooms, ...zooms] });
}

async function readNote(projectId: string, key: string) {
  try {
    const raw = JSON.parse((await (await getMedia(projectId, key))?.text()) ?? "null");
    const res = parseProject({ id: projectId, title: raw?.title, clips: [raw?.clip] });
    const clip = res.ok ? res.project.clips[0] : undefined;
    return res.ok && clip ? { title: res.project.title, clip } : null;
  } catch {
    return null;
  }
}

/** Makes a take of the files a closed tab left; the video's title when there was something to keep. */
async function recoverTake(projectId: string, key: string): Promise<string | null> {
  const note = await readNote(projectId, key);
  if (!note) return null;
  const { clip } = note;
  const project = await getProject(projectId);
  if (project?.clips.some((c) => c.id === clip.id)) {
    // Kept just before the tab closed.
    await forgetNote(projectId, clip.id);
    return null;
  }
  const found = async (m: Media | null): Promise<Media | null> => {
    if (!m) return null;
    if ((await getMedia(projectId, m.key))?.size) return finalizeMedia(projectId, m);
    // The tab closed once the seekable copy had taken the file's place.
    const copy = { ...m, key: `${m.key}-r`, type: `${m.type.split("/")[0]}/webm` };
    return (await getMedia(projectId, copy.key))?.size ? copy : null;
  };
  const poster = `${clip.id}-poster`;
  const take = await measured(projectId, {
    ...clip,
    screen: await found(clip.screen),
    camera: await found(clip.camera),
    mic: await found(clip.mic),
    poster: (await getMedia(projectId, poster)) ? poster : null,
  });
  if (take.duration < 0.5) {
    // A file whose length cannot be read is not an empty one: left for a later visit.
    const files = [take.screen, take.camera, take.mic];
    if (files.some((m) => m && (m.duration === 0 || m.duration >= 0.5))) return null;
    for (const k of takeFiles(clip)) await deleteMedia(projectId, k).catch(() => undefined);
    return null;
  }
  const saved = await addTake(projectId, note.title, take, []);
  await forgetNote(projectId, clip.id);
  return saved.title;
}

/** Takes left by a tab that closed while recording or saving them; the titles of their videos. */
export async function recoverTakes(): Promise<string[]> {
  const titles: string[] = [];
  // Without locks there is no telling a take being recorded in another tab from an abandoned one.
  if (!navigator.locks) return titles;
  for (const { projectId, key } of await mediaKeys(TAKE_NOTE)) {
    await navigator.locks.request(
      lockName(key.slice(0, -TAKE_NOTE.length)),
      { ifAvailable: true },
      async (lock) => {
        const title = lock ? await recoverTake(projectId, key).catch(() => null) : null;
        if (title !== null) titles.push(title);
      },
    );
  }
  return titles;
}
