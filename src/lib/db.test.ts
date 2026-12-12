import { afterEach, expect, test } from "bun:test";
import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import type { InstalledPluginRecord } from "@/types/plugin";
import {
  getContinueWatchingPage,
  getEpisodeProgress,
  recordPlaybackProgress,
  removeContinueWatching,
  installPlugin,
  listPlugins,
  updatePluginSettings,
  updateInstalledPlugin,
  setPluginEnabled,
  deletePlugin,
} from "./db";

afterEach(() => deleteDB("tsuki-v2"));

const anime = {
  id: 8,
  idMal: null,
  title: "Test",
  titles: [],
  coverImage: null,
  status: null,
  averageScore: null,
  episodes: 12,
  nextAiringEpisode: null,
};
const progress = {
  episode: 1,
  positionSec: 0,
  durationSec: null,
  completed: false,
  pluginId: null,
  optionLabel: null,
};

test.each([0, -1, 1.5, Infinity, NaN])(
  "rejects invalid keys and pagination (%p)",
  async (value) => {
    await expect(getContinueWatchingPage(value, 24)).rejects.toThrow(RangeError);
    await expect(getContinueWatchingPage(1, value)).rejects.toThrow(RangeError);
    await expect(recordPlaybackProgress({ ...anime, id: value }, progress)).rejects.toThrow(
      RangeError,
    );
    await expect(recordPlaybackProgress(anime, { ...progress, episode: value })).rejects.toThrow(
      RangeError,
    );
  },
);

test.each([-1, Infinity, NaN])("rejects invalid times (%p)", async (value) => {
  await expect(recordPlaybackProgress(anime, { ...progress, positionSec: value })).rejects.toThrow(
    RangeError,
  );
  await expect(recordPlaybackProgress(anime, { ...progress, durationSec: value })).rejects.toThrow(
    RangeError,
  );
});

function extension(id: string): InstalledPluginRecord {
  return {
    id,
    installedAt: 1,
    updatedAt: Date.now() + 100_000,
    enabled: true,
    settings: {},
    bundleCode: "export {}",
    manifest: {
      schemaVersion: 1,
      id,
      name: "Demo",
      authors: [],
      languages: [],
      version: "1.0.0",
      entry: "https://plugins.test/demo.js",
      capabilities: ["source:stream"],
      permissions: { hosts: [] },
      settingsSchema: [
        { key: "enabled", type: "boolean", label: "Use", default: false },
        {
          key: "lang",
          type: "select",
          label: "Language",
          options: [{ value: "en", label: "English" }],
        },
        { key: "title", type: "text", label: "Title" },
      ],
    },
  };
}

test("only one simultaneous settings edit commits against a revision, using the live schema", async () => {
  const record = extension("settings");
  const { id, updatedAt } = record;
  await installPlugin(record);
  const first = updatePluginSettings(id, updatedAt, {
    title: "First",
    enabled: "true",
    lang: "invalid",
    unknown: "extra",
  });
  const second = updatePluginSettings(id, updatedAt, { title: "Second" });
  await Promise.all([first, expect(second).rejects.toThrow("removed or updated")]);
  expect((await listPlugins()).find((plugin) => plugin.id === id)).toEqual({
    ...record,
    settings: { title: "First", enabled: false, lang: "en" },
    updatedAt: updatedAt + 1,
  });
  await deletePlugin(id, record.installedAt);
  await expect(updatePluginSettings(id, updatedAt + 1, {})).rejects.toThrow("removed or updated");
});

test("downloads merge settings and toggles but conflict with other manifest updates", async () => {
  const record = extension("catalog");
  const { id, updatedAt, manifest } = record;
  await installPlugin(record);
  await setPluginEnabled(id, record.installedAt, false);
  await updatePluginSettings(id, updatedAt, { title: "Edited" });
  const next = { ...manifest, permissions: { hosts: [], needsProxy: true } };
  await updateInstalledPlugin(record, next, record.bundleCode!);
  await expect(updatePluginSettings(id, updatedAt + 1, { title: "Stale" })).rejects.toThrow(
    "removed or updated",
  );
  await expect(updateInstalledPlugin(record, manifest, "export {}")).rejects.toThrow(
    "during download",
  );
  expect((await listPlugins()).find((plugin) => plugin.id === id)).toMatchObject({
    enabled: false,
    settings: { title: "Edited" },
    manifest: next,
    updatedAt: updatedAt + 2,
  });
  await deletePlugin(id, record.installedAt);
});

test("each history row compares the playback action time independently", async () => {
  const write = (episode: number, positionSec: number, time: number) =>
    recordPlaybackProgress(anime, { ...progress, episode, positionSec }, time);
  const current = async () => (await getContinueWatchingPage(1, 1)).entries[0];
  expect(await write(1, 70, 200)).toBe(true);
  expect(await write(1, 25, 100)).toBe(false);
  expect(await write(2, 45, 150)).toBe(true);
  expect(await getEpisodeProgress(anime.id, 1)).toMatchObject({ positionSec: 70, updatedAt: 200 });
  expect(await getEpisodeProgress(anime.id, 2)).toMatchObject({ positionSec: 45, updatedAt: 150 });
  expect(await current()).toMatchObject({ currentEpisode: 1, positionSec: 70, updatedAt: 200 });
  expect(await write(1, 0, 400)).toBe(true);
  expect(await current()).toMatchObject({ positionSec: 0, updatedAt: 400 });
  expect(await write(1, 25, 400)).toBe(true);
  expect(await getEpisodeProgress(anime.id, 1)).toMatchObject({ positionSec: 25, updatedAt: 400 });
});

test("removing history blocks delayed playback from any episode until a new action", async () => {
  const before = Date.now() - 1;
  await recordPlaybackProgress(anime, progress, before - 1);
  await removeContinueWatching(anime.id);
  for (const episode of [1, 2]) {
    expect(await recordPlaybackProgress(anime, { ...progress, episode }, before)).toBe(true);
    expect(await getContinueWatchingPage(1, 1)).toEqual({ entries: [], totalCount: 0 });
  }
  await recordPlaybackProgress(anime, { ...progress, episode: 3 }, Date.now() + 1);
  expect((await getContinueWatchingPage(1, 1)).entries[0]).toMatchObject({ currentEpisode: 3 });
});

test("toggle and removal cannot affect a replacement installation", async () => {
  const record = extension("replace");
  const { id, installedAt } = record;
  await installPlugin(record);
  await deletePlugin(id, installedAt);
  await expect(setPluginEnabled(id, installedAt, false)).rejects.toThrow("removed or replaced");
  await expect(deletePlugin(id, installedAt)).rejects.toThrow("removed or replaced");
  const replacement = { ...record, installedAt: installedAt + 1 };
  await installPlugin(replacement);
  await expect(setPluginEnabled(id, installedAt, false)).rejects.toThrow("removed or replaced");
  await expect(deletePlugin(id, installedAt)).rejects.toThrow("removed or replaced");
  expect((await listPlugins()).find((plugin) => plugin.id === id)).toEqual(replacement);
  await deletePlugin(id, replacement.installedAt);
});
