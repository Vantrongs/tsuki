import { afterEach, expect, mock, spyOn, test } from "bun:test";
import "fake-indexeddb/auto";
import { compileModule } from "svelte/compiler";
import * as database from "../lib/db";
import * as errors from "../lib/errors";
import type { Settings } from "../types/storage";
import type { InstalledPluginRecord } from "../types/plugin";

const ts = new Bun.Transpiler({ loader: "ts" });
Bun.plugin({
  name: "svelte-stores",
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const source = ts.transformSync(await Bun.file(path).text());
      return { contents: compileModule(source, { filename: path }).js.code, loader: "js" };
    });
  },
});
mock.module("@/lib/db", () => database);
mock.module("@/lib/errors", () => errors);
const db = await import("@/lib/db");
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false }),
  localStorage: { getItem: () => null, setItem: mock() },
  document: {
    documentElement: {
      classList: { contains: () => false, toggle: mock() },
      toggleAttribute: mock(),
    },
  },
});
const { settingsStore, DEFAULT_SETTINGS } = await import("./settings.svelte");
const { pluginsStore } = await import("./plugins.svelte");
const { historyStore } = await import("./history.svelte");

afterEach(() => mock.restore());

test("overlapping failed settings changes roll back only their own edits", async () => {
  const first = Promise.withResolvers<Settings>();
  const second = Promise.withResolvers<Settings>();
  spyOn(db, "saveSettings").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const a = settingsStore.update({ theme: "dark" });
  const b = settingsStore.update({ historyPageSize: 12 });
  expect(settingsStore.dark).toBe(true);
  first.reject(new Error("first"));
  await expect(a).rejects.toThrow("first");
  expect(settingsStore.dark).toBe(false);
  expect(settingsStore.settings.historyPageSize).toBe(12);
  second.reject(new Error("second"));
  await expect(b).rejects.toThrow("second");
  expect(settingsStore.settings).toEqual(DEFAULT_SETTINGS);
  expect(settingsStore.loading).toBe(false);
});

test("creating the settings row excludes failed edits and keeps pending changes visible", async () => {
  spyOn(db, "saveSettings").mockRejectedValueOnce(new Error("quota"));
  const first = settingsStore.update({ theme: "dark" });
  const second = settingsStore.update({ historyPageSize: 36 });
  await expect(first).rejects.toThrow("quota");
  await second;
  const saved = { ...DEFAULT_SETTINGS, historyPageSize: 36 };
  expect(await db.readSettings()).toEqual(saved);
  expect(settingsStore.settings).toEqual(saved);
  const pending = Promise.withResolvers<Settings>();
  spyOn(db, "saveSettings").mockReturnValueOnce(pending.promise);
  const edit = settingsStore.update({ theme: "dark" });
  await settingsStore.hydrate();
  expect(settingsStore.dark).toBe(true);
  pending.reject(new Error("quota"));
  await expect(edit).rejects.toThrow("quota");
  expect(settingsStore.settings).toEqual(saved);
});

test("failed networking writes leave newer edits visible and roll back to the saved URL", async () => {
  const webtorBaseUrl = "https://saved.test";
  await settingsStore.update({ webtorBaseUrl });
  const first = Promise.withResolvers<Settings>();
  const second = Promise.withResolvers<Settings>();
  spyOn(db, "saveSettings").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const a = settingsStore.update({ webtorBaseUrl: "https://rejected.test" });
  const b = settingsStore.update({ webtorBaseUrl: "https://newer.test" });
  first.reject(new Error("quota"));
  await expect(a).rejects.toThrow("quota");
  expect(settingsStore.settings.webtorBaseUrl).toBe("https://newer.test");
  second.reject(new Error("quota"));
  await expect(b).rejects.toThrow("quota");
  expect(settingsStore.settings.webtorBaseUrl).toBe(webtorBaseUrl);
  expect(settingsStore.error).toBe("quota");
});

test("plugin readers share one subscription and require fresh data after the last disconnect", async () => {
  const read = Promise.withResolvers<InstalledPluginRecord[]>();
  const pending = Promise.withResolvers<InstalledPluginRecord[]>();
  const list = spyOn(db, "listPlugins")
    .mockReturnValueOnce(read.promise)
    .mockReturnValueOnce(pending.promise);
  const unsubscribe = mock();
  const subscribe = spyOn(db, "onChange").mockReturnValue(unsubscribe);
  const leaveFirst = pluginsStore.connect();
  const leaveSecond = pluginsStore.connect();
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledTimes(1);
  expect(pluginsStore.ready).toBe(false);
  read.resolve([]);
  await read.promise;
  expect(pluginsStore.ready).toBe(true);
  leaveFirst();
  expect(pluginsStore.ready).toBe(true);
  expect(unsubscribe).not.toHaveBeenCalled();
  leaveSecond();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(pluginsStore.ready).toBe(false);
  const leave = pluginsStore.connect();
  expect(list).toHaveBeenCalledTimes(2);
  expect(pluginsStore.ready).toBe(false);
  leave();
  pending.resolve([]);
  await pending.promise;
  expect(pluginsStore.ready).toBe(false);
});

test("a failed plugin install cannot suppress a successful install's snapshot", async () => {
  const plugin = { id: "installed", enabled: true } as InstalledPluginRecord;
  const read = Promise.withResolvers<InstalledPluginRecord[]>();
  spyOn(db, "listPlugins").mockReturnValueOnce(read.promise);
  const first = pluginsStore.install(plugin);
  const duplicate = pluginsStore.install(plugin);
  await expect(duplicate).rejects.toThrow();
  expect(pluginsStore.loading).toBe(true);
  read.resolve([plugin]);
  await first;
  expect(pluginsStore.plugins).toEqual([plugin]);
  expect(pluginsStore.enabledPlugins).toEqual([plugin]);
  expect(pluginsStore.error).toBeTruthy();
  expect(pluginsStore.loading).toBe(false);
});

test("a failed removal leaves a sibling history refresh and error visible", async () => {
  await historyStore.loadPage(1, 24);
  const snapshot = Promise.withResolvers<Awaited<ReturnType<typeof db.getContinueWatchingPage>>>();
  spyOn(db, "getContinueWatchingPage").mockReturnValueOnce(snapshot.promise);
  spyOn(db, "removeContinueWatching")
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error("refused"));
  const first = historyStore.remove(1);
  await expect(historyStore.remove(2)).rejects.toThrow("refused");
  expect(historyStore.loading).toBe(true);
  snapshot.resolve({ entries: [], totalCount: 1 });
  await first;
  expect(historyStore.totalCount).toBe(1);
  expect(historyStore.error).toBe("refused");
  expect(historyStore.loading).toBe(false);
});

test("the newest page wins even while the older request keeps loading", async () => {
  const slow = Promise.withResolvers<Awaited<ReturnType<typeof db.getContinueWatchingPage>>>();
  spyOn(db, "getContinueWatchingPage")
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce({ entries: [], totalCount: 30 });
  const first = historyStore.loadPage(1, 24);
  await historyStore.loadPage(2, 24);
  expect(historyStore.loading).toBe(true);
  slow.resolve({ entries: [], totalCount: 0 });
  await first;
  expect(historyStore.page).toBe(2);
  expect(historyStore.totalCount).toBe(30);
  expect(historyStore.loading).toBe(false);
});
