import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { manifestContractKey, pluginSettings } from "./plugins/manifest";
import type { AnimeSummary } from "@/types/anime";
import type { InstalledPluginRecord, PluginManifestV1 } from "@/types/plugin";
import type { ContinueWatchingEntry, EpisodeProgress, Settings } from "@/types/storage";

interface TsukiDB extends DBSchema {
  settings: { key: "app"; value: { key: "app"; value: Settings } };
  continueWatching: {
    key: number;
    value: ContinueWatchingEntry;
    indexes: { "by-updated": number };
  };
  continueWatchingDeletions: { key: number; value: { animeId: number; deletedAt: number } };
  episodeProgress: {
    key: [number, number];
    value: EpisodeProgress;
    indexes: { "by-anime": number };
  };
  plugins: { key: string; value: InstalledPluginRecord };
}

let connection: Promise<IDBPDatabase<TsukiDB>> | undefined;

function database() {
  return (connection ??= openDB<TsukiDB>("tsuki-v2", 1, {
    upgrade(db) {
      db.createObjectStore("settings", { keyPath: "key" });
      db.createObjectStore("continueWatching", { keyPath: "animeId" }).createIndex(
        "by-updated",
        "updatedAt",
      );
      db.createObjectStore("continueWatchingDeletions", { keyPath: "animeId" });
      db.createObjectStore("episodeProgress", { keyPath: ["animeId", "episode"] }).createIndex(
        "by-anime",
        "animeId",
      );
      db.createObjectStore("plugins", { keyPath: "id" });
    },
    blocking(_current, _next, event) {
      (event.target as IDBDatabase).close();
      connection = undefined;
    },
    terminated() {
      connection = undefined;
    },
  }).catch((error) => {
    connection = undefined;
    throw error;
  }));
}

type Topic = "settings" | "history" | "plugins";
const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("tsuki-v2-sync")
    : undefined;

export function onChange(topic: Topic, refresh: () => void) {
  function receive(event: MessageEvent) {
    if (event.data === topic) refresh();
  }
  channel?.addEventListener("message", receive);
  return () => channel?.removeEventListener("message", receive);
}

function notify(topic: Topic) {
  channel?.postMessage(topic);
}

export async function readSettings() {
  return (await (await database()).get("settings", "app"))?.value;
}

export async function saveSettings(defaults: Settings, patch?: Partial<Settings>) {
  const tx = (await database()).transaction("settings", "readwrite");
  const current = patch ? (await tx.store.get("app"))?.value : undefined;
  const value = { ...(current ?? defaults), ...patch };
  await Promise.all([tx.store.put({ key: "app", value }), tx.done]);
  notify("settings");
  return value;
}

export type PlaybackProgress = Omit<EpisodeProgress, "animeId" | "updatedAt">;

function requirePositiveInteger(value: number, field: string) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${field} must be a positive integer`);
  }
}

export async function recordPlaybackProgress(
  anime: AnimeSummary,
  progress: PlaybackProgress,
  recordedAt = Date.now(),
) {
  requirePositiveInteger(anime.id, "Anime ID");
  requirePositiveInteger(progress.episode, "Episode");
  const { positionSec, durationSec, episode } = progress;
  if (
    !Number.isFinite(positionSec) ||
    positionSec < 0 ||
    (durationSec !== null && (!Number.isFinite(durationSec) || durationSec < 0))
  ) {
    throw new RangeError("Playback times must be finite and non-negative");
  }

  const tx = (await database()).transaction(
    ["episodeProgress", "continueWatching", "continueWatchingDeletions"],
    "readwrite",
  );
  const episodes = tx.objectStore("episodeProgress");
  const history = tx.objectStore("continueWatching");
  const deletions = tx.objectStore("continueWatchingDeletions");
  const [ep, cw, deletion] = await Promise.all([
    episodes.get([anime.id, episode]),
    history.get(anime.id),
    deletions.get(anime.id),
  ]);
  const updateEpisode = !ep || recordedAt >= ep.updatedAt;
  const updateHistory =
    (!cw || recordedAt >= cw.updatedAt) && (!deletion || recordedAt >= deletion.deletedAt);
  const entry: ContinueWatchingEntry = {
    animeId: anime.id,
    idMal: anime.idMal,
    title: anime.title,
    coverImage: anime.coverImage,
    status: anime.status,
    averageScore: anime.averageScore,
    episodes: anime.episodes,
    currentEpisode: episode,
    positionSec,
    durationSec,
    updatedAt: recordedAt,
  };
  const writes: Promise<unknown>[] = [tx.done];
  try {
    if (updateEpisode)
      writes.push(episodes.put({ ...progress, animeId: anime.id, updatedAt: recordedAt }));
    if (updateHistory) {
      writes.push(history.put(entry));
      if (deletion) writes.push(deletions.delete(anime.id));
    }
  } catch (error) {
    // A synchronous clone failure does not abort already queued requests.
    tx.abort();
    await Promise.allSettled(writes);
    throw error;
  }
  await Promise.all(writes);
  if (updateEpisode || updateHistory) notify("history");
  return updateEpisode;
}

export async function getEpisodeProgress(animeId: number, episode: number) {
  return (await database()).get("episodeProgress", [animeId, episode]);
}

export async function listAnimeProgress(animeId: number) {
  return (await database()).getAllFromIndex("episodeProgress", "by-anime", animeId);
}

export async function getContinueWatchingPage(page: number, pageSize: number) {
  requirePositiveInteger(page, "Page");
  requirePositiveInteger(pageSize, "Page size");
  const tx = (await database()).transaction("continueWatching");
  const totalCount = await tx.store.count();
  const offset = (page - 1) * pageSize;
  const entries: ContinueWatchingEntry[] = [];
  if (offset < totalCount) {
    let cursor = await tx.store.index("by-updated").openCursor(null, "prev");
    if (cursor && offset) cursor = await cursor.advance(offset);
    while (cursor) {
      entries.push(cursor.value);
      if (entries.length === pageSize) break;
      cursor = await cursor.continue();
    }
  }
  await tx.done;
  return { entries, totalCount };
}

export async function removeContinueWatching(animeId: number) {
  const tx = (await database()).transaction(
    ["continueWatching", "continueWatchingDeletions"],
    "readwrite",
  );
  await Promise.all([
    tx.objectStore("continueWatching").delete(animeId),
    tx.objectStore("continueWatchingDeletions").put({ animeId, deletedAt: Date.now() }),
    tx.done,
  ]);
  notify("history");
}

export async function listPlugins() {
  return (await database()).getAll("plugins");
}

export async function installPlugin(record: InstalledPluginRecord) {
  await (await database()).add("plugins", record);
  notify("plugins");
}

export async function updateInstalledPlugin(
  expected: InstalledPluginRecord,
  nextManifest: PluginManifestV1,
  nextBundleCode: string,
) {
  const tx = (await database()).transaction("plugins", "readwrite");
  const live = await tx.store.get(expected.id);
  // A concurrent settings save advances updatedAt but can still be merged into this download.
  if (
    !live ||
    live.installedAt !== expected.installedAt ||
    live.bundleCode !== expected.bundleCode ||
    manifestContractKey(live.manifest) !== manifestContractKey(expected.manifest)
  ) {
    throw new Error("The extension was removed or updated during download. Review it and retry.");
  }
  const record = {
    ...live,
    manifest: nextManifest,
    bundleCode: nextBundleCode,
    settings: pluginSettings(nextManifest, live),
    updatedAt: Math.max(Date.now(), live.updatedAt + 1),
  };
  await Promise.all([tx.store.put(record), tx.done]);
  notify("plugins");
}

export async function updatePluginSettings(
  id: string,
  expectedUpdatedAt: number,
  nextSettings: InstalledPluginRecord["settings"],
) {
  const tx = (await database()).transaction("plugins", "readwrite");
  const record = await tx.store.get(id);
  if (!record || record.updatedAt !== expectedUpdatedAt) {
    throw new Error(
      "The extension was removed or updated while you were editing. Review the current settings and retry.",
    );
  }
  const settings = pluginSettings(record.manifest, { ...record, settings: nextSettings });
  await Promise.all([
    tx.store.put({ ...record, settings, updatedAt: Math.max(Date.now(), record.updatedAt + 1) }),
    tx.done,
  ]);
  notify("plugins");
}

async function installation(id: string, expectedInstalledAt: number) {
  const tx = (await database()).transaction("plugins", "readwrite");
  const record = await tx.store.get(id);
  if (!record || record.installedAt !== expectedInstalledAt) {
    throw new Error(
      "The extension was removed or replaced. Review the current installation and retry.",
    );
  }
  return { tx, record };
}

export async function setPluginEnabled(id: string, expectedInstalledAt: number, enabled: boolean) {
  const { tx, record } = await installation(id, expectedInstalledAt);
  await Promise.all([tx.store.put({ ...record, enabled }), tx.done]);
  notify("plugins");
}

export async function deletePlugin(id: string, expectedInstalledAt: number) {
  const { tx } = await installation(id, expectedInstalledAt);
  await Promise.all([tx.store.delete(id), tx.done]);
  notify("plugins");
}
