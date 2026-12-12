import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockAniList } from "./anilist";

const manifest = {
  schemaVersion: 1,
  id: "demo",
  name: "Demo",
  version: "1.0.0",
  authors: [],
  languages: [],
  capabilities: ["source:stream"],
  permissions: { hosts: ["https://api.test"] },
  entry: "https://plugins.test/demo.js",
  settingsSchema: [{ key: "language", label: "Language", type: "text", default: "en" }],
};

async function review(page: Page, plugin = manifest) {
  await page.route("https://plugins.test/manifest.json", (route) =>
    route.fulfill({ json: plugin }),
  );
  await page.goto("/#/extensions");
  await page.getByLabel("Manifest JSON URL").fill("https://plugins.test/manifest.json");
  await page.getByRole("button", { name: "Review manifest" }).click();
}

async function install(page: Page, code: string, plugin = manifest) {
  await page.route(plugin.entry, (route) => route.fulfill({ body: code }));
  await review(page, plugin);
  await page.getByRole("button", { name: "Install", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Enable " + plugin.name })).toBeChecked();
}

test("numeric search keeps exact, title and MAL-less matches and bounds the episode list", async ({
  page,
}) => {
  await mockAniList(page);
  await page.goto("/");
  await page.getByLabel("Search anime").fill("86");
  await expect(page.locator("article h3")).toHaveText(["Exact ID", "86 EIGHTY-SIX", "No MAL ID"]);
  await page.getByTitle("No MAL ID").click();
  await expect(page.getByRole("heading", { name: "Long Show" })).toBeVisible();
  await expect(page.getByLabel("Jump to episode")).toHaveAttribute("max", "1200");
  const list = page.getByRole("region", { name: "Episodes" });
  await expect(list.getByRole("listitem")).toHaveCount(100);
  await list.getByLabel("Search episodes").fill("112");
  const episode = list.getByRole("button", { name: /^Episode 112\b/ });
  await episode.click();
  await expect(page).toHaveURL("/#/anime/21?ep=112");
  await expect(episode).toHaveAttribute("aria-current", "true");
});

test("opaque worker enforces connect-src and broker permissions and cleans up", async ({
  page,
}) => {
  await mockAniList(page);
  const requests: string[] = [];
  await page.route("https://*.test/api/*", (route) => {
    requests.push(route.request().url());
    return route.fulfill({ body: "Allowed", headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await install(
    page,
    `
    export async function resolve({catalog}, ctx) {
      if (!(self instanceof DedicatedWorkerGlobalScope) || self.origin !== "null") throw Error("Wrong origin");
      const violation = new Promise(resolve => self.addEventListener("securitypolicyviolation", resolve, {once:true}));
      const blocked = await fetch("https://api.test/api/direct").then(() => false, () => true);
      if (!blocked || (await violation).effectiveDirective !== "connect-src" ||
          !(await violation).originalPolicy.includes("connect-src 'none'")) throw Error("Missing CSP");
      const denied = await ctx.fetch("https://other.test/api/denied").then(() => "", error => error.message);
      if (!denied.includes("Host not permitted")) throw Error("Missing host check");
      const response = await ctx.fetch("https://api.test/api/allowed");
      return [{ id: "ok", label: [await response.text(), catalog.malId, ...catalog.titles].join(" "),
        source: {kind: "hls", url: "https://video.test/main.m3u8"} }];
    }`,
    { ...manifest, id: "kodik" },
  );
  await page.route("https://video.test/main.m3u8", (route) =>
    route.fulfill({
      body: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=200000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhigh.m3u8\n",
    }),
  );
  await page.route("https://video.test/{high,low}.m3u8", () => {});
  await page.evaluate(() => {
    const original = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return type === "application/vnd.apple.mpegurl" ? "maybe" : original.call(this, type);
    };
  });
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByLabel("Search anime").fill("86");
  await page.getByTitle("No MAL ID").click();
  await page.getByRole("button", { name: "Demo" }).click();
  await expect(page.getByLabel("Release")).toHaveText("Allowed 123 Long Show");
  await expect(page.getByLabel("Quality")).toBeVisible();
  expect(requests).toEqual(["https://api.test/api/allowed"]);
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("returning from Home hides removed extensions through a delayed read, failure and retry", async ({
  page,
  context,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await mockAniList(page);
  await install(page, "export function resolve() { return []; }");
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.getByLabel("Search anime")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/#/extensions");
  other.once("dialog", (dialog) => dialog.accept());
  await other.getByRole("button", { name: "Remove" }).click();
  await expect(other.getByText(/No extensions installed/)).toBeVisible();
  await install(other, "export {}", { ...manifest, id: "new", name: "Replacement" });
  await page.evaluate(() => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      const request = getAll.apply(this, args);
      if (this.name !== "plugins") return request;
      IDBObjectStore.prototype.getAll = getAll;
      request.addEventListener(
        "success",
        (event) => {
          event.stopImmediatePropagation();
          window.addEventListener(
            "release",
            () => {
              Object.defineProperty(request, "error", {
                value: new Error("Extension read failed"),
              });
              request.dispatchEvent(new Event("error"));
            },
            { once: true },
          );
          document.title = "Plugin read held";
        },
        { once: true },
      );
      return request;
    };
  });
  await page.getByLabel("Search anime").fill("86");
  await page.getByTitle("Exact ID").click();
  await expect(page).toHaveTitle("Plugin read held");
  const sources = page.getByRole("group", { name: "Playback source" });
  await expect(sources.getByRole("button")).toHaveText(["Direct Magnet / Stream"]);
  await page.evaluate(() => window.dispatchEvent(new Event("release")));
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Extension read failed");
  await expect(sources.getByRole("button")).toHaveText(["Direct Magnet / Stream"]);
  const url = "https://video.test/direct.mp4";
  await page.route(url, () => {});
  await page.getByLabel("Magnet or stream URL").fill(url);
  await page.getByRole("button", { name: "Load stream" }).click();
  await expect(page.locator("video")).toHaveAttribute("src", url);
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(sources.getByRole("button")).toHaveText(["Replacement", "Direct Magnet / Stream"]);
  await expect(alert).toHaveCount(0);
  await expect(page.locator("video")).toHaveAttribute("src", url);
  expect(errors).toEqual([]);
});

test("failed toggle rolls back and the next attempt succeeds", async ({ page }) => {
  await install(page, "export {}");
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = put;
      throw new Error("Write refused for " + args[0].id);
    };
  });
  const enabled = page.getByLabel("Enable Demo");
  await enabled.click();
  await expect(page.getByText("Could not change this extension.", { exact: false })).toContainText(
    "Write refused",
  );
  await expect(enabled).toBeChecked();
  await enabled.click();
  await expect(enabled).not.toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const change of ["disable and edit", "delete"]) {
  test("catalog update respects concurrent " + change, async ({ page, context }) => {
    await install(page, "export {}");
    const other = await context.newPage();
    const next = {
      ...manifest,
      version: "2.0.0",
      settingsSchema: [
        ...manifest.settingsSchema,
        { key: "extra", label: "Extra", type: "text", default: "added" },
      ],
    };
    await review(other, next);
    let finish!: () => void;
    const download = new Promise<void>((resolve) => (finish = resolve));
    await other.route(manifest.entry, async (route) => {
      await download;
      await route.fulfill({ body: "export const version = 2" });
    });
    const started = other.waitForRequest(manifest.entry);
    await other.getByRole("button", { name: "Update" }).click();
    await started;
    const enabled = other.getByLabel("Enable Demo");
    if (change === "delete") {
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Remove" }).click();
      await expect(enabled).toHaveCount(0);
      finish();
      await expect(other.getByText(/removed or updated/).first()).toBeVisible();
      await page.reload();
      await expect(page.getByText(/No extensions installed/)).toBeVisible();
    } else {
      await page.getByLabel("Enable Demo").uncheck();
      await expect(enabled).not.toBeChecked();
      await page.locator("summary").click();
      await page.getByLabel("Language").fill("fr");
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      finish();
      await expect(page.getByRole("heading", { name: "Demo v2.0.0" })).toBeVisible();
      await expect(page.getByLabel("Enable Demo")).not.toBeChecked();
      await expect(page.getByLabel("Language")).toHaveValue("fr");
      await expect(page.getByLabel("Extra")).toHaveValue("added");
    }
  });
}

test("uncommitted settings survive an earlier save and another tab's changes", async ({
  page,
  context,
}) => {
  await page.goto("/#/settings");
  const other = await context.newPage();
  await other.goto("/#/settings");
  const fields = ["Webtor base URL", "Webtor API key", "CORS proxy URL", "Plugin catalog URL"];
  for (const name of fields) {
    await page.getByLabel(name).evaluate((element) => {
      const input = element as HTMLInputElement;
      input.value = "https://previous.test";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.value = "https://draft.test";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(other.getByLabel(name)).toHaveValue("https://previous.test");
  }
  await other.getByLabel("History Page Size").selectOption("12");
  await expect(page.getByLabel("History Page Size")).toHaveValue("12");
  for (const name of fields) await expect(page.getByLabel(name)).toHaveValue("https://draft.test");
});

test("a failed networking save reverts only the submitted draft", async ({ page, context }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.goto("/#/settings");
  const other = await context.newPage();
  await other.goto("/#/settings");
  const field = page.getByLabel("Webtor base URL");
  await field.fill("https://saved.test");
  await field.blur();
  await expect(other.getByLabel("Webtor base URL")).toHaveValue("https://saved.test");
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "settings")
        throw new Error("Write refused for " + args[0].value.webtorBaseUrl);
      return put.apply(this, args);
    };
  });
  await field.fill("https://rejected.test");
  await field.blur();
  await expect(page.getByRole("alert")).toContainText("Write refused for https://rejected.test");
  await expect(field).toHaveValue("https://saved.test");
  await field.fill("https://rejected-again.test");
  await field.evaluate((input: HTMLInputElement) => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.value = "https://newer.test";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page.getByRole("alert")).toContainText(
    "Write refused for https://rejected-again.test",
  );
  await expect(field).toHaveValue("https://newer.test");
  expect(errors).toEqual([]);
});

async function historyDatabase(page: Page) {
  await page.goto("/");
  await expect(page.getByText("Search for an anime", { exact: false })).toBeVisible();
  return page.evaluateHandle(
    () =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("tsuki-v2");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      }),
  );
}

test("failed pagination keeps page one visible and retries page two", async ({ page }) => {
  const db = await historyDatabase(page);
  await db.evaluate((database) => {
    const tx = database.transaction("continueWatching", "readwrite");
    for (let id = 1; id <= 25; id++) {
      tx.objectStore("continueWatching").put({
        animeId: id,
        title: "Show " + id,
        currentEpisode: 1,
        updatedAt: id,
        coverImage: null,
        status: null,
        averageScore: null,
        episodes: 12,
      });
    }
    tx.oncomplete = () => {
      const channel = new BroadcastChannel("tsuki-v2-sync");
      channel.postMessage("history");
      channel.close();
    };
  });
  await expect(page.getByTitle("Show 25", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const open = IDBIndex.prototype.openCursor;
    IDBIndex.prototype.openCursor = function () {
      IDBIndex.prototype.openCursor = open;
      throw new Error("Page read failed");
    };
  });
  const current = page.getByLabel("History pages").locator('[aria-current="page"]');
  await page.getByLabel("Next page").click();
  await expect(page.getByRole("alert")).toContainText("Page read failed");
  await expect(current).toHaveText("1");
  await expect(page.getByTitle("Show 25", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry loading history" }).click();
  await expect(current).toHaveText("2");
  await expect(page.locator("article h3")).toHaveText(["Show 1"]);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

async function openStream(page: Page, episode = 1) {
  await mockAniList(page);
  await page.route("https://video.test/sample.mp4", () => {});
  await page.goto("/#/anime/21?ep=" + episode);
  await page.getByLabel("Magnet or stream URL").fill("https://video.test/sample.mp4");
  await page.getByRole("button", { name: "Load stream" }).click();
  await page.locator("video").evaluate((video: HTMLVideoElement) => {
    Object.defineProperties(video, {
      readyState: { value: HTMLMediaElement.HAVE_METADATA },
      duration: { value: 100 },
      currentTime: { value: 0, writable: true },
    });
  });
}

function seek(page: Page, time: number) {
  return page.locator("video").evaluate((video: HTMLVideoElement, value) => {
    video.currentTime = value;
    video.dispatchEvent(new Event("seeked"));
  }, time);
}

function savedPosition(db: Awaited<ReturnType<typeof historyDatabase>>) {
  return db.evaluate(
    (database) =>
      new Promise<number>((resolve, reject) => {
        const read = database
          .transaction("episodeProgress")
          .objectStore("episodeProgress")
          .get([21, 1]);
        read.onsuccess = () => resolve(read.result.positionSec);
        read.onerror = () => reject(read.error);
      }),
  );
}

test("automatic restore and disposal leave another tab's progress alone, user seeks can reset it", async ({
  page,
  context,
}) => {
  const db = await historyDatabase(page);
  const position = () => savedPosition(db);
  await openStream(page);
  await seek(page, 25);
  await expect(page.getByText("Playback recorded")).toBeAttached();
  const other = await context.newPage();
  await openStream(other);
  await seek(page, 70);
  await expect.poll(position).toBe(70);
  const restore = await other.locator("video").evaluate((video: HTMLVideoElement) => {
    for (const event of ["loadedmetadata", "timeupdate", "seeked", "timeupdate"]) {
      video.dispatchEvent(new Event(event));
    }
    return video.currentTime;
  });
  expect(restore).toBe(25);
  await other.getByRole("link", { name: "Home", exact: true }).click();
  await expect(other.locator("article")).toContainText("70% watched");
  expect(await position()).toBe(70);
  await other.goto("/#/anime/21");
  await expect(other.getByText("Playback recorded")).toBeAttached();
  await seek(page, 0);
  await expect(other.getByText("Playback recorded")).toHaveCount(0);
  expect(await position()).toBe(0);
});

async function failSeek(page: Page, time: number, failures = 1) {
  await page.evaluate((remaining) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      if (--remaining === 0) IDBObjectStore.prototype.put = put;
      throw new Error("Write refused");
    };
  }, failures);
  const logged = page.waitForEvent("console", (message) =>
    message.text().includes("Could not save playback progress"),
  );
  await seek(page, time);
  await logged;
}

test("a failed progress write stays unrecorded and retries on disposal", async ({ page }) => {
  await openStream(page);
  await failSeek(page, 45);
  await expect(page.getByText("Playback recorded")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("article")).toContainText("45% watched");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a failed disposal retry alerts until the next successful playback save", async ({ page }) => {
  await openStream(page);
  await failSeek(page, 45, 2);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Load stream" }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Could not save playback progress");
  await expect(alert).toBeVisible();
  await expect(page.getByText("Playback recorded")).toHaveCount(0);
  await page.locator("video").evaluate((video) => {
    Object.defineProperties(video, { readyState: { value: 1 }, currentTime: { value: 30 } });
    video.dispatchEvent(new Event("seeked"));
  });
  await expect(page.getByText("Playback recorded")).toBeAttached();
  await expect(alert).toHaveCount(0);
});

test("remounting the episode list waits for a queued disposal write", async ({ page }) => {
  const db = await historyDatabase(page);
  await openStream(page);
  await page.locator("video").evaluate((video: HTMLVideoElement) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      IDBObjectStore.prototype.put = put;
      request.addEventListener(
        "success",
        (event) => {
          event.stopImmediatePropagation();
          window.addEventListener("release", () => request.dispatchEvent(new Event("success")), {
            once: true,
          });
          document.title = "Save held";
        },
        { once: true },
      );
      return request;
    };
    video.dispatchEvent(new Event("seeked"));
    video.currentTime = 45;
  });
  await expect(page).toHaveTitle("Save held");
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.getByLabel("Search anime")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("region", { name: "Episodes" })).toBeVisible();
  expect(await savedPosition(db)).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("release")));
  await expect.poll(() => savedPosition(db)).toBe(45);
  await expect(page.locator('[aria-current="true"]').getByText("Playback recorded")).toBeAttached();
});

test("detail and unrelated plugin updates keep the video and converted tracks alive", async ({
  page,
  context,
}) => {
  let finish!: () => void;
  await mockAniList(page, new Promise<void>((resolve) => (finish = resolve)));
  await page.route("https://video.test/sample.mp4", () => {});
  await page.route("https://video.test/sub.srt", (route) =>
    route.fulfill({
      body: "1\n00:00:00,000 --> 00:00:01,000\n<i>Hello</i> --> there, 2 < 3 and 5 > 4, <hero> & friends",
    }),
  );
  await page.route("https://video.test/sub.ass", (route) =>
    route.fulfill({
      body: String.raw`[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\p1}m 0 0 l 100 0
Dialogue: 0,0:00:02.30,0:00:04.45,Default,,0,0,0,,World{\p1}m 0 0{\bord2}l 1 1{\p0}\N\Ncontinued`,
    }),
  );
  await page.route("https://video.test/missing.srt", (route) => route.fulfill({ status: 404 }));
  await install(
    page,
    `
    export function resolve() {
      return [{ id: "1", label: "Video", source: {
        kind: "mp4", url: "https://video.test/sample.mp4",
        subtitles: ["sub.srt", "sub.ass", "missing.srt"].map(name => ({
          label: name, language: "en", url: "https://video.test/" + name, format: name.split(".")[1],
        })),
      }}];
    }`,
  );
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByLabel("Search anime").fill("86");
  await page.getByTitle("No MAL ID").click();
  await page.getByRole("button", { name: "Demo" }).click();
  await expect(page.locator("track")).toHaveCount(2);
  await expect(page.getByRole("alert")).toContainText("missing.srt. HTTP 404");
  const tracks = page.locator("track");
  await tracks.evaluateAll((elements: HTMLTrackElement[]) => {
    for (const element of elements) element.track.mode = "hidden";
  });
  await expect
    .poll(() =>
      tracks.evaluateAll((elements: HTMLTrackElement[]) =>
        elements.map(({ track }) =>
          Array.from(track.cues ?? [], (cue) => (cue as VTTCue).getCueAsHTML().textContent),
        ),
      ),
    )
    .toEqual([["Hello --> there, 2 < 3 and 5 > 4, <hero> & friends"], ["World\ncontinued"]]);
  const urls = await page
    .locator("track")
    .evaluateAll((tracks: HTMLTrackElement[]) => tracks.map((t) => t.src));
  const readTracks = () =>
    page.evaluate(
      (sources) =>
        Promise.all(
          sources.map(async (url) => {
            try {
              return await (await fetch(url)).text();
            } catch {
              return null;
            }
          }),
        ),
      urls,
    );
  expect(await readTracks()).toEqual([
    expect.stringContaining("Hello"),
    expect.stringContaining("World"),
  ]);
  finish();
  await expect(page.locator("video")).toHaveAttribute("aria-label", "Long Show · Episode 1");
  const other = await context.newPage();
  await install(other, "export {}", { ...manifest, id: "second", name: "Second" });
  await expect(page.getByRole("button", { name: "Second" })).toBeVisible();
  expect(
    await page
      .locator("track")
      .evaluateAll((tracks: HTMLTrackElement[]) => tracks.map((t) => t.src)),
  ).toEqual(urls);
  await page.locator("video").evaluate((video) => {
    Object.defineProperties(video, { readyState: { value: 1 }, currentTime: { value: 20 } });
    video.dispatchEvent(new Event("pause"));
  });
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("article h3")).toHaveText("Long Show");
  expect(await readTracks()).toEqual([null, null]);
});

test("returning to a previously saved time retries after a superseded write", async ({ page }) => {
  await openStream(page);
  await seek(page, 25);
  await expect(page.getByText("Playback recorded")).toBeAttached();
  const logged = page.waitForEvent("console", (message) =>
    message.text().includes("Could not save playback progress"),
  );
  await page.locator("video").evaluate((video: HTMLVideoElement) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (args[0].positionSec === 25) {
        IDBObjectStore.prototype.put = put;
        throw new Error("Write refused");
      }
      return put.apply(this, args);
    };
    for (const time of [70, 25]) {
      video.currentTime = time;
      video.dispatchEvent(new Event("seeked"));
    }
  });
  await logged;
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("article")).toContainText("25% watched");
});

for (const action of ["Retry", "Choose file", "Retry after failed list"]) {
  test(
    action + " reopens a torrent using Webtor settings changed in another tab",
    async ({ page, context }) => {
      await mockAniList(page);
      const other = await context.newPage();
      await other.goto("/#/settings");
      const endpoint = other.getByLabel("Webtor base URL");
      await endpoint.fill("https://old.test");
      await endpoint.blur();
      const requests: string[][] = [];
      let failList = action === "Retry after failed list";
      await page.route("https://*.test/api/v1/resource**", (route) => {
        const request = route.request();
        const { hostname, pathname } = new URL(request.url());
        const changed = hostname === "new.test";
        if (changed) requests.push([pathname, request.headers().authorization]);
        if (pathname.endsWith("/resource"))
          return route.fulfill({ json: { id: changed ? "new" : "old" } });
        if (pathname.endsWith("/list")) {
          if (changed && failList) {
            failList = false;
            return route.fulfill({ status: 503 });
          }
          return route.fulfill({
            json: [
              { path: "A/01.mkv", id: 1 },
              { path: "B/01.mkv", id: changed ? 3 : 2 },
            ],
          });
        }
        if (!changed) return route.fulfill({ status: 403 });
        return route.fulfill({ json: { url: "/play.m3u8" } });
      });
      await page.route("https://new.test/play.m3u8", () => {});
      await page.goto("/#/anime/21");
      await page.getByLabel("Magnet or stream URL").fill("magnet:?xt=urn:btih:" + "a".repeat(40));
      await page.getByRole("button", { name: "Load stream" }).click();
      const choice = page.getByRole("dialog").getByText("B/01.mkv");
      await expect(choice).toBeVisible();
      if (action === "Retry") {
        await choice.click();
        await expect(page.getByRole("alert")).toContainText("Webtor denied access");
      }
      await endpoint.fill("https://new.test");
      await other.getByLabel("Webtor API key").fill("updated");
      await other.getByLabel("Webtor API key").blur();
      // The theme change confirms that the player tab received the preceding settings edits.
      await other.getByRole("combobox", { name: "Theme" }).selectOption("dark");
      await expect(page.locator("html")).toHaveClass(/dark/);
      if (action === "Retry") await page.getByRole("button", { name: "Retry" }).click();
      else await choice.click();
      const reopen = [
        ["/api/v1/resource", "Bearer updated"],
        ["/api/v1/resource/new/list", "Bearer updated"],
      ];
      if (action === "Retry after failed list") {
        await expect(page.getByRole("alert")).toContainText("HTTP 503");
        expect(requests.splice(0)).toEqual(reopen);
        await page.getByRole("button", { name: "Retry" }).click();
      }
      await expect(page.locator("video")).toBeVisible();
      expect(requests).toEqual([...reopen, ["/api/v1/resource/new/export/3", "Bearer updated"]]);
    },
  );
}

test("native-only HLS receives Webtor VTT, SRT and ASS sidecars from the same season", async ({
  page,
}) => {
  await mockAniList(page);
  await page.goto("/#/settings");
  await page.getByLabel("Webtor base URL").fill("https://webtor.test");
  await page.getByLabel("Webtor base URL").blur();
  await page.evaluate(() => {
    for (const key of ["MediaSource", "ManagedMediaSource", "WebKitMediaSource"]) {
      Reflect.deleteProperty(window, key);
    }
    HTMLMediaElement.prototype.canPlayType = (type) =>
      type === "application/vnd.apple.mpegurl" ? "maybe" : "";
  });
  const files = [
    "Season 1/01.container",
    "Season 1/01.en.vtt",
    "Season 1/01.ru.srt",
    "Season 1/01.ja.ass",
    "Season 2/01.en.vtt",
    "Season 1/01.en.srt",
    "Season 1/01.es.vtt",
    "Season 2/01.mkv",
  ];
  const exports: string[] = [];
  await page.route("https://webtor.test/api/v1/resource**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/resource")) return route.fulfill({ json: { id: "r" } });
    if (path.endsWith("/list"))
      return route.fulfill({
        json: files.map((path, id) => ({ path, id, mediaFormat: id === 0 ? "VIDEO" : "" })),
      });
    const id = path.split("/").at(-1)!;
    exports.push(id);
    if (id === "0")
      return route.fulfill({
        json: {
          exports: {
            stream: {
              url: "/play.m3u8",
              html_tag: {
                tracks: [
                  {
                    src: "/01.en.srt/~vtt/01.en.vtt?token=sample",
                    srclang: "en",
                    label: "Attached",
                  },
                ],
              },
            },
          },
        },
      });
    return route.fulfill({
      json: { url: id === "5" ? "/01.en.srt?download=true" : "/track/" + id },
    });
  });
  await page.route("https://webtor.test/play.m3u8", () => {});
  await page.route("https://webtor.test/track/1", (route) => route.fulfill({ body: "WEBVTT\n\n" }));
  await page.route("https://webtor.test/track/2", (route) =>
    route.fulfill({ body: "1\n00:00:00,000 --> 00:00:01,000\nHello" }),
  );
  await page.route("https://webtor.test/track/3", (route) =>
    route.fulfill({ body: "Dialogue: 0,0:00:02.30,0:00:04.45,Default,,0,0,0,,World" }),
  );
  await page.goto("/#/anime/21");
  await page.getByLabel("Magnet or stream URL").fill("magnet:?xt=urn:btih:" + "a".repeat(40));
  await page.getByRole("button", { name: "Load stream" }).click();
  const picker = page.getByRole("dialog", { name: "Torrent files" });
  await expect(picker.getByText("Season 2/01.mkv")).toBeVisible();
  expect(exports).toEqual([]);
  await picker.getByText("Season 1/01.container").click();
  await expect(page.locator("video")).toHaveAttribute("src", "https://webtor.test/play.m3u8");
  await expect(page.locator('track[srclang="es"]')).toHaveCount(1);
  await expect(page.locator("track")).toHaveCount(5);
  await expect(page.locator('track[label="Attached"]')).toHaveAttribute(
    "src",
    "https://webtor.test/01.en.srt/~vtt/01.en.vtt?token=sample",
  );
  await expect(page.locator('track[label="Season 1 · 01.en.vtt"]')).toHaveAttribute(
    "src",
    "https://webtor.test/track/1",
  );
  for (const lang of ["ru", "ja"])
    await expect(page.locator('track[srclang="' + lang + '"]')).toHaveAttribute("src", /^blob:/);
  expect(exports).toEqual(["0", "1", "2", "3", "6"]);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a stale extension settings form reports a conflict and reloads the updated schema", async ({
  page,
  context,
}) => {
  await install(page, "export {}");
  await page.locator("summary").click();
  await page.getByLabel("Language").fill("draft");
  const other = await context.newPage();
  const next = {
    ...manifest,
    settingsSchema: [
      ...manifest.settingsSchema,
      { key: "extra", label: "Extra", type: "text", default: "added" },
    ],
  };
  await review(other, next);
  await other.route(manifest.entry, (route) => route.fulfill({ body: "export {}" }));
  await other.getByRole("button", { name: "Update" }).click();
  await expect(other.getByRole("button", { name: "Installed", exact: true })).toBeVisible();
  await expect(page.getByLabel("Language")).toHaveValue("draft");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("alert")).toContainText("removed or updated");
  await expect(page.getByLabel("Extra")).toHaveValue("added");
  await expect(page.getByLabel("Language")).toHaveValue("en");
  await page.getByLabel("Language").fill("fr");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await other.reload();
  await other.locator("summary").click();
  await expect(other.getByLabel("Language")).toHaveValue("fr");
  await expect(other.getByLabel("Extra")).toHaveValue("added");
});

test("Kodik keeps the chosen translation across selector and embedded episode changes", async ({
  page,
}) => {
  await mockAniList(page);
  const code = await readFile(new URL("../plugins/kodik/index.ts", import.meta.url), "utf8");
  const plugin = {
    ...manifest,
    id: "kodik",
    name: "Kodik",
    capabilities: ["source:embed"],
    permissions: { hosts: ["https://kodikapi.com"], embedOrigins: ["https://kodik.info"] },
    settingsSchema: [{ key: "token", label: "Token", type: "secret", default: "test" }],
  };
  await install(page, code, plugin);
  const results = [1, 2].map((id) => ({
    translation: { id, title: "Dub " + id },
    link: "https://kodik.info/dub/" + id,
    type: "anime-serial",
    last_episode: id === 2 ? 3 : 4,
  }));
  await page.route("https://kodikapi.com/search?*", (route) =>
    route.fulfill({ json: { results } }),
  );
  await page.route("https://kodik.info/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<body>Playing</body>" }),
  );
  await page.goto("/#/anime/21");
  const kodik = page.getByRole("button", { name: "Kodik" });
  await kodik.click();
  const release = page.getByLabel("Release");
  const frame = page.locator("iframe[title]");
  await expect(release).toHaveValue("kodik-1");
  await release.selectOption("kodik-2");
  await expect(frame).toHaveAttribute("src", "https://kodik.info/dub/2?episode=1");
  await page.getByRole("button", { name: /^Episode 2\b/ }).click();
  await expect(frame).toHaveAttribute("src", "https://kodik.info/dub/2?episode=2");
  await expect(release).toHaveValue("kodik-2");
  await frame
    .contentFrame()
    .locator("body")
    .evaluate(() =>
      parent.postMessage({ key: "kodik_player_current_episode", value: { episode: 3 } }, "*"),
    );
  await expect(page).toHaveURL("/#/anime/21?ep=3");
  await expect(frame).toHaveAttribute("src", "https://kodik.info/dub/2?episode=3");
  await expect(release).toHaveValue("kodik-2");
  await page.getByRole("button", { name: /^Episode 4\b/ }).click();
  await expect(frame).toHaveAttribute("src", "https://kodik.info/dub/1?episode=4");
  await page.getByRole("button", { name: "Direct Magnet / Stream" }).click();
  await page.getByRole("button", { name: /^Episode 1\b/ }).click();
  await kodik.click();
  await expect(frame).toHaveAttribute("src", "https://kodik.info/dub/1?episode=1");
});

for (const bridge of ["tsuki-v1", "kodik"]) {
  test(
    bridge + " restore, pause and disposal preserve another tab's later seek",
    async ({ page, context }) => {
      const other = await context.newPage();
      const url = "https://embed.test/episode";
      const plugin = {
        ...manifest,
        capabilities: ["source:embed"],
        permissions: { hosts: [], embedOrigins: ["https://embed.test"] },
      };
      const source = { kind: "embed", url, bridge };
      await install(
        other,
        `export function resolve() {
      return [{id:"1",label:"Episode",source:${JSON.stringify(source)}}];
    }`,
        plugin,
      );
      await mockAniList(other);
      await other.route(url, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<body>
      <script>addEventListener("message", event => document.body.textContent = JSON.stringify(event.data))</script>
    </body>`,
        }),
      );
      const db = await historyDatabase(page);
      await openStream(page);
      await seek(page, 25);
      await expect.poll(() => savedPosition(db)).toBe(25);
      await other.goto("/#/anime/21");
      await other.getByRole("button", { name: "Demo" }).click();
      const frame = other.frameLocator('iframe[src="https://embed.test/episode"]').locator("body");
      const kodik = bridge === "kodik";
      const time = (positionSec: number) =>
        kodik
          ? { key: "kodik_player_time_update", value: positionSec }
          : { type: "tsuki:embed:time", positionSec, durationSec: 100 };
      const pause = kodik ? { key: "kodik_player_pause" } : { type: "tsuki:embed:pause" };
      await frame.evaluate(
        (_, event) => parent.postMessage(event, "*"),
        kodik ? time(0) : { type: "tsuki:embed:ready" },
      );
      await expect(frame).toHaveText(
        JSON.stringify(
          kodik
            ? { key: "kodik_player_api", value: { method: "seek", seconds: 25 } }
            : { type: "tsuki:embed:seek", seconds: 25 },
        ),
      );
      await seek(page, 70);
      await expect.poll(() => savedPosition(db)).toBe(70);
      await other.evaluate(() => {
        window.addEventListener("message", (event) => {
          if (event.origin === "https://embed.test" && event.data === "finished")
            document.title = "Paused";
        });
      });
      await frame.evaluate(
        (_, events) => {
          for (const event of events) parent.postMessage(event, "*");
        },
        [time(1), time(25), pause, "finished"],
      );
      await expect(other).toHaveTitle("Paused");
      await other.getByRole("link", { name: "Home", exact: true }).click();
      await expect(other.locator("article")).toContainText("70% watched");
      expect(await savedPosition(db)).toBe(70);
    },
  );
}

test("same-version manifest permission changes invalidate playback and keep errors actionable", async ({
  page,
  context,
}) => {
  await mockAniList(page);
  const code = `export async function resolve(_, ctx) {
    await ctx.fetch("https://api.test/source");
    return [{id:"video", label:"Video", source:{kind:"mp4", url:"https://video.test/movie.mp4"}}];
  }`;
  await page.route("https://api.test/source", (route) => route.fulfill({ body: "ok" }));
  await page.route("https://video.test/movie.mp4", () => {});
  await install(page, code);
  await page.goto("/#/anime/21");
  await page.getByRole("button", { name: "Demo" }).click();
  await expect(page.locator("video")).toBeVisible();
  const other = await context.newPage();
  await review(other, { ...manifest, permissions: { hosts: [] } });
  await other.route(manifest.entry, (route) => route.fulfill({ body: code }));
  await other.getByRole("button", { name: "Update" }).click();
  await expect(page.getByRole("alert")).toContainText("Host not permitted");
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("a blank playback failure still presents a Retry action", async ({ page }) => {
  await mockAniList(page);
  await install(page, 'export function resolve() { throw "  "; }');
  await page.goto("/#/anime/21");
  await page.getByRole("button", { name: "Demo" }).click();
  await expect(page.getByRole("alert")).toContainText("Playback failed.");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("reloading a stream samples the video before teardown and resumes that position", async ({
  page,
}) => {
  await openStream(page);
  await page.locator("video").evaluate((video: HTMLVideoElement) => {
    video.currentTime = 31;
  });
  const original = await page.locator("video").elementHandle();
  await page.getByRole("button", { name: "Load stream" }).click();
  await original.waitForElementState("hidden");
  const restored = await page.locator("video").evaluate((video: HTMLVideoElement) => {
    Object.defineProperties(video, {
      readyState: { value: HTMLMediaElement.HAVE_METADATA },
      duration: { value: 100 },
      currentTime: { value: 0, writable: true },
    });
    video.dispatchEvent(new Event("loadedmetadata"));
    return video.currentTime;
  });
  expect(restored).toBe(31);
});

test("disposal skips an old failed seek after a cross-tab save but a fresh rewind wins", async ({
  page,
  context,
}) => {
  const db = await historyDatabase(page);
  await openStream(page);
  await failSeek(page, 25);
  const other = await context.newPage();
  await openStream(other);
  await seek(other, 70);
  await expect(page.getByText("Playback recorded")).toBeAttached();
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("article")).toContainText("70% watched");
  await openStream(page);
  const restored = await page.locator("video").evaluate((video: HTMLVideoElement) => {
    video.dispatchEvent(new Event("loadedmetadata"));
    video.dispatchEvent(new Event("seeked"));
    return video.currentTime;
  });
  expect(restored).toBe(70);
  expect(await savedPosition(db)).toBe(70);
  await seek(page, 25);
  await expect.poll(() => savedPosition(db)).toBe(25);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator("article")).toContainText("25% watched");
});

test("a local commit during a history refresh preserves the other tab's episode", async ({
  page,
  context,
}) => {
  await openStream(page);
  const other = await context.newPage();
  await openStream(other, 2);
  await page.evaluate(() => {
    const getAll = IDBIndex.prototype.getAll;
    IDBIndex.prototype.getAll = function (...args) {
      const request = getAll.apply(this, args);
      IDBIndex.prototype.getAll = getAll;
      request.addEventListener(
        "success",
        (event) => {
          event.stopImmediatePropagation();
          window.addEventListener("release", () => request.dispatchEvent(new Event("success")), {
            once: true,
          });
          document.title = "Snapshot held";
        },
        { once: true },
      );
      return request;
    };
  });
  await seek(other, 50);
  await expect(page).toHaveTitle("Snapshot held");
  await seek(page, 25);
  const recorded = page.getByText("Playback recorded");
  await expect(page.locator('[aria-current="true"]').getByText("Playback recorded")).toBeAttached();
  await page.evaluate(() => window.dispatchEvent(new Event("release")));
  await expect(recorded).toHaveCount(2);
});

test("re-enabling an extension leaves an explicitly loaded direct stream playing", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await install(other, "export function resolve() { return []; }");
  await mockAniList(page);
  const url = "https://video.test/direct.mp4";
  await page.route(url, () => {});
  await page.goto("/#/anime/21");
  const demo = page.getByRole("button", { name: "Demo" });
  await demo.click();
  await expect(demo).toHaveAttribute("aria-pressed", "true");
  await other.getByLabel("Enable Demo").uncheck();
  await page.getByLabel("Magnet or stream URL").fill(url);
  await page.getByRole("button", { name: "Load stream" }).click();
  await expect(page.locator("video")).toHaveAttribute("src", url);
  const video = await page.locator("video").elementHandle();
  await other.getByLabel("Enable Demo").check();
  await expect(demo).toHaveAttribute("aria-pressed", "false");
  expect(await video.evaluate((element) => element.isConnected)).toBe(true);
  await expect(page.locator("video")).toHaveAttribute("src", url);
});

for (const action of ["toggle", "remove"]) {
  test(
    "stale extension " + action + " refreshes the card and preserves the replacement",
    async ({ page, context }) => {
      await page.addInitScript(() => Reflect.deleteProperty(window, "BroadcastChannel"));
      await install(page, "export {}");
      const other = await context.newPage();
      await other.goto("/#/extensions");
      other.once("dialog", (dialog) => dialog.accept());
      await other.getByRole("button", { name: "Remove" }).click();
      await expect(other.getByText(/No extensions installed/)).toBeVisible();
      await install(other, "export const replacement = true", { ...manifest, name: "Replacement" });
      await expect(page.getByLabel("Enable Demo")).toBeChecked();
      if (action === "toggle") await page.getByLabel("Enable Demo").click();
      else {
        page.once("dialog", (dialog) => dialog.accept());
        await page.getByRole("button", { name: "Remove" }).click();
      }
      const card = page.getByRole("article").filter({ hasText: "Replacement" });
      await expect(card.getByRole("alert")).toContainText("removed or replaced");
      await expect(card.getByLabel("Enable Replacement")).toBeChecked();
      await other.reload();
      await expect(other.getByLabel("Enable Replacement")).toBeChecked();
    },
  );
}
