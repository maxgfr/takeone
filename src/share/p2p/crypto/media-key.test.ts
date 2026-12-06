import { expect, test } from "bun:test";
import { createJoinKey, createMediaBox, openMediaBox } from "./media-key";

test("a fresh media root is recoverable only by its intended viewer", () => {
  const viewer = createJoinKey();
  const otherViewer = createJoinKey();
  const media = createMediaBox(viewer.publicText);
  const second = createMediaBox(viewer.publicText);
  try {
    const opened = openMediaBox(viewer.secret, media.box);
    expect(opened).toEqual(media.key);
    opened.fill(0);
    expect(second.key).not.toEqual(media.key);
    expect(() => openMediaBox(otherViewer.secret, media.box)).toThrow();
  } finally {
    viewer.secret.fill(0);
    otherViewer.secret.fill(0);
    media.key.fill(0);
    second.key.fill(0);
  }
});
