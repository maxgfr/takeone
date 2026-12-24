/** Nothing recorded is lost: a full disk, a closed tab, two tabs on one project; and the editor by keyboard and on a phone. */
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

async function start(page: Page, title: string | null) {
  if (title) {
    await page.goto("./#/record");
    await page.getByLabel("Name").fill(title);
  }
  await page.getByLabel("Camera", { exact: true }).selectOption("");
  await page.getByLabel("Microphone", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(page.getByText("Recording", { exact: true })).toBeVisible({ timeout: 10_000 });
}

async function record(page: Page, title: string | null, seconds = 2) {
  await start(page, title);
  await page.waitForTimeout(seconds * 1000);
  await page.getByRole("button", { name: /Stop/ }).first().click();
  await expect(page.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 20_000 });
}

/** Seconds of the edit, read from the time code ("0:01 / 0:03"). */
async function length(page: Page): Promise<number> {
  const text = (await page.locator(".tc").textContent()) ?? "";
  const [m = "0", s = "0"] = (text.split("/")[1] ?? "").trim().split(":");
  return Number(m) * 60 + Number(s);
}

async function files(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const names: string[] = [];
    const walk = async (d: FileSystemDirectoryHandle) => {
      for await (const h of d.values()) {
        if (h.kind === "directory") await walk(h as FileSystemDirectoryHandle);
        else names.push(h.name);
      }
    };
    await walk(await navigator.storage.getDirectory());
    return names.sort();
  });
}

async function allow(context: BrowserContext) {
  await context.grantPermissions(["camera", "microphone"]);
}

test("a take stops when the storage is full, and is kept up to there", async ({
  page,
  context,
}) => {
  await allow(context);
  await page.addInitScript(() => {
    const write = FileSystemWritableFileStream.prototype.write;
    FileSystemWritableFileStream.prototype.write = function (chunk) {
      if ((window as { full?: boolean }).full)
        return Promise.reject(new DOMException("full", "QuotaExceededError"));
      return write.call(this, chunk);
    };
  });
  await start(page, "Full disk");
  await page.waitForTimeout(6500);
  await page.evaluate(() => {
    (window as { full?: boolean }).full = true;
  });
  // It ends by itself, says why, and opens in the editor.
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Full disk", {
    timeout: 20_000,
  });
  await expect(page.locator(".toast-error")).toContainText(/full.*kept up to 0:0/i);
  const seconds = await length(page);
  expect(seconds).toBeGreaterThanOrEqual(4);
  expect(seconds).toBeLessThanOrEqual(6);
});

test("a take whose tab closed while recording comes back at the next visit", async ({
  page,
  context,
}) => {
  await allow(context);
  await start(page, "Closed too soon");
  // Another tab opened meanwhile leaves the take alone.
  const other = await context.newPage();
  await other.goto("./");
  await expect(other.getByText("Nothing recorded yet.")).toBeVisible();
  await page.waitForTimeout(6500);
  await page.close();

  await other.reload();
  await expect(other.locator(".toast")).toContainText("Closed too soon", { timeout: 15_000 });
  await other.getByRole("button", { name: /^Closed too soon/ }).click();
  await expect(other.getByLabel("Title", { exact: true })).toHaveValue("Closed too soon");
  expect(await length(other)).toBeGreaterThanOrEqual(4);
  // Once, and with nothing left behind but the take's own files.
  expect((await files(other)).filter((f) => !/-(screen|camera|mic)-r$|-poster$/.test(f))).toEqual(
    [],
  );
  await other.goto("./#/");
  await other.reload();
  await expect(other.locator(".lib-item")).toHaveCount(1);
});

test("a take added in another tab survives an edit made here", async ({ page, context }) => {
  await allow(context);
  await record(page, "Two tabs");
  const other = await context.newPage();
  await other.goto(page.url().replace("#/edit/", "#/record?project="));
  await record(other, null);
  await expect(other.locator(".tr-take")).toHaveCount(2);

  await page.getByLabel("Title", { exact: true }).fill("Renamed here");
  await expect(page.locator(".tr-take")).toHaveCount(2);
  await other.reload();
  await expect(other.getByLabel("Title", { exact: true })).toHaveValue("Renamed here");
  await expect(other.locator(".tr-take")).toHaveCount(2);
});

test("a tab with no edits of its own takes up the other's, and never undoes them", async ({
  page,
  context,
}) => {
  await allow(context);
  await record(page, "First name");
  const other = await context.newPage();
  await other.goto(page.url());
  await other.getByLabel("Title", { exact: true }).fill("Renamed there");
  await other.waitForTimeout(1500);

  // Coming back to this tab, then leaving the editor.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Renamed there");
  await page.getByRole("button", { name: "Home" }).click();
  await expect(page.getByRole("button", { name: /^Renamed there/ })).toBeVisible();
  await other.reload();
  await expect(other.getByLabel("Title", { exact: true })).toHaveValue("Renamed there");
});

test("what comes to a tab in the background goes to the video as another tab edited it", async ({
  page,
  context,
}) => {
  await allow(context);
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  let answer = () => {};
  const asked = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await context.route(/models\.dev|openrouter\.ai/, (r) => r.abort());
  await context.route("https://api.openai.com/v1/audio/transcriptions", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    await asked;
    const words = [{ word: "Hello.", start: 0.2, end: 0.6 }];
    await route.fulfill({
      headers: cors,
      json: { text: "Hello.", language: "english", duration: 2, words },
    });
  });
  await record(page, "First name");
  await page.locator(".tr-settings summary").click();
  await page.getByRole("button", { name: "AI settings" }).click();
  await page.getByLabel("Provider").selectOption("openai");
  await page.getByLabel("API key").fill("sk-test");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByLabel("Transcribe with").selectOption("provider");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await expect(page.locator(".tr-busy")).toBeVisible();

  const other = await context.newPage();
  await other.goto(page.url());
  await other.getByLabel("Title", { exact: true }).fill("Renamed there");
  await other.waitForTimeout(1500);
  answer();
  await expect(page.locator(".w")).toHaveCount(1, { timeout: 15_000 });
  await page.waitForTimeout(1500);
  await other.reload();
  await expect(other.getByLabel("Title", { exact: true })).toHaveValue("Renamed there");
  await expect(other.locator(".w")).toHaveCount(1);
});

test("a take a closed tab left comes back where the browser cannot write files", async ({
  page,
  context,
}) => {
  await allow(context);
  await context.addInitScript(() => {
    delete (FileSystemFileHandle.prototype as { createWritable?: unknown }).createWritable;
  });
  // The tab closes once the files are written, before the video is saved.
  await page.addInitScript(() => {
    const open = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      if (args[0] !== "projects" || args[1] !== "readwrite") return open.apply(this, args);
      (window as { saving?: boolean }).saving = true;
      // Never answered.
      return { objectStore: () => ({ get: () => ({}) }) } as unknown as IDBTransaction;
    };
  });
  await start(page, "Not saved yet");
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: /Stop/ }).first().click();
  await page.waitForFunction(() => (window as { saving?: boolean }).saving);
  await page.close();

  const other = await context.newPage();
  await other.goto("./");
  await expect(other.locator(".toast")).toContainText("Not saved yet", { timeout: 15_000 });
  await other.getByRole("button", { name: /^Not saved yet/ }).click();
  expect(await length(other)).toBeGreaterThanOrEqual(1);
});

test("a project this version cannot read keeps its files", async ({ page, context }) => {
  await allow(context);
  await record(page, "From later");
  const before = await files(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("takeone");
      r.onsuccess = () => resolve(r.result);
    });
    const store = db.transaction("projects", "readwrite").objectStore("projects");
    const all = store.getAll();
    all.onsuccess = () => store.put({ ...all.result[0], version: 99 });
    await new Promise((r) => (store.transaction.oncomplete = r));
  });
  // Two days later.
  await page.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 2 * 24 * 60 * 60 * 1000;
  });
  await page.goto("./#/");
  await page.reload();
  await expect(page.getByText("Nothing recorded yet.")).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await files(page)).toEqual(before);
});

test("the editor answers the keyboard, and shares only its own video", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await allow(context);
  await record(page, "Private one");

  // Space on a button reached with Tab presses it.
  await page.getByRole("button", { name: "Undo" }).focus();
  await page.getByLabel("Title", { exact: true }).focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => document.activeElement?.textContent?.trim() === "Export")) break;
  }
  await page.keyboard.press("Space");
  const dialog = page.getByRole("dialog", { name: "Export and share" });
  await expect(dialog).toBeVisible();
  // Closing it gives the focus back.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeFocused();

  await page.keyboard.press("Space");
  await dialog.getByLabel("Resolution").selectOption("720");
  const download = page.waitForEvent("download", { timeout: 90_000 });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await download;
  const share = dialog.getByRole("button", { name: "Share the last video live" });
  await expect(share).toBeVisible();
  await page.keyboard.press("Escape");

  // Edited since, it is not the last video any more: what was cut must not be shared.
  const video = page.getByRole("slider", { name: "Position in the video" });
  const box = await video.boundingBox();
  if (!box) throw new Error("no timeline");
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Cut", exact: true }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Share a live link" })).toBeVisible();
  await expect(share).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(share).toBeVisible();
  await page.keyboard.press("Escape");

  // Another project, in the same visit.
  await page.getByRole("button", { name: "Home" }).click();
  await page.getByRole("link", { name: "Record", exact: true }).click();
  await page.getByLabel("Name").fill("Public one");
  await record(page, null);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(share).toHaveCount(0);
});

test("the editor fits a phone", async ({ page, context }) => {
  await allow(context);
  await page.setViewportSize({ width: 360, height: 740 });
  await record(page, "On a phone");
  const wide = await page.evaluate(() =>
    [".transcript", ".ed-center", ".inspector"].map(
      (s) => document.querySelector(s)?.getBoundingClientRect().width ?? 0,
    ),
  );
  for (const w of wide) expect(w).toBeGreaterThan(330);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeInViewport();
});
