import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { AnimeSummary } from "@/types/anime";
import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import {
  getContinueWatchingPage,
  getEpisodeProgress,
  recordPlaybackProgress,
  removeContinueWatching,
  type PlaybackProgress,
} from "../db";
import {
  awaitPendingProgressWrites,
  ProgressWriter,
  VideoProgressGate,
  EmbedProgressGate,
  type Progress,
} from "./progress";

const anime = {
  id: 21,
  idMal: null,
  title: "Show",
  titles: [],
  coverImage: null,
  status: null,
  averageScore: null,
  episodes: 12,
  nextAiringEpisode: null,
};
const source = { episode: 1, pluginId: "demo", optionLabel: "English" };
const at = (positionSec: number) => ({
  positionSec,
  durationSec: 100,
  completed: false,
  recordedAt: Date.now(),
});

beforeEach(() => {
  spyOn(Date, "now").mockReturnValue(100);
});

function playback() {
  const save = mock(
    async (_anime: AnimeSummary, _progress: PlaybackProgress, _recordedAt: number) => true,
  );
  const commits: Progress[] = [];
  const errors: string[] = [];
  const writer = new ProgressWriter(
    () => anime,
    source,
    save,
    (progress) => commits.push(progress),
    (message) => errors.push(message),
  );
  return { writer, save, commits, errors };
}

afterEach(async () => {
  await awaitPendingProgressWrites();
  mock.restore();
  await deleteDB("tsuki-v2");
});

test("a later seek failure still reports the first commit and retries only the latest on disposal", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  const { writer, save, commits } = playback();
  save.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("quota"));
  writer.record(at(70), true);
  writer.record(at(25), true);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(70)]);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(70), at(25)]);
  expect(save.mock.calls.map(([, p]) => p.positionSec)).toEqual([70, 25, 25]);
});

const video = () => ({
  currentTime: 0,
  duration: 100,
  readyState: 1,
  paused: true,
  seeking: false,
});

test("video restore clamps the target and stays clean through pause and disposal", async () => {
  const { writer, save } = playback();
  const gate = new VideoProgressGate(writer, 150);
  const player = video();
  gate.handle("timeupdate", player);
  gate.handle("loadedmetadata", player);
  expect(player.currentTime).toBe(100);
  gate.handle("seeking", player);
  player.currentTime = 99;
  gate.handle("pause", player);
  gate.handle("seeked", player);
  player.paused = false;
  gate.handle("timeupdate", player);
  gate.handle("pause", player);
  gate.sampleBeforeStop(player);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(save).not.toHaveBeenCalled();
});

test("a paused HLS startup seek stays clean until the user scrubs", async () => {
  const { writer, commits } = playback();
  const gate = new VideoProgressGate(writer, 0);
  const player = { ...video(), currentTime: 12, seeking: true };
  gate.expectStartupSeek(player.currentTime);
  gate.handle("seeking", player);
  gate.sampleBeforeStop(player);
  player.seeking = false;
  gate.handle("seeked", player);
  gate.handle("pause", player);
  gate.sampleBeforeStop(player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([]);
  player.currentTime = 40;
  gate.handle("seeking", player);
  gate.handle("seeked", player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(40)]);
});

test("HLS buffering cannot reclassify a pending or committed user seek as startup", async () => {
  const { writer, commits } = playback();
  const gate = new VideoProgressGate(writer, 0);
  const player = { ...video(), currentTime: 25, seeking: true };
  gate.handle("seeking", player);
  gate.expectStartupSeek(player.currentTime);
  spyOn(Date, "now").mockReturnValue(200);
  player.seeking = false;
  gate.handle("seeked", player);
  player.currentTime = 40;
  gate.expectStartupSeek(player.currentTime);
  gate.handle("seeking", player);
  gate.handle("seeked", player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([{ ...at(25), recordedAt: 100 }, at(40)]);
});

test("a user seek preempting restore saves immediately, including a reset to zero", async () => {
  const { writer, commits } = playback();
  const gate = new VideoProgressGate(writer, 25);
  const player = video();
  gate.handle("loadedmetadata", player);
  player.currentTime = 0;
  gate.handle("seeked", player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(0)]);
});

test("an explicit seek back to a previously saved position commits again after another tab writes", async () => {
  const { writer, commits } = playback();
  const gate = new VideoProgressGate(writer, 0);
  const player = { ...video(), currentTime: 25 };
  gate.handle("seeked", player);
  await awaitPendingProgressWrites();
  const other = playback();
  other.writer.record(at(70), true);
  await awaitPendingProgressWrites();
  gate.handle("pause", player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(25)]);
  gate.handle("seeked", player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(25), at(25)]);
});

test.each(["seeked", "stop"] as const)(
  "a paused scrub interrupting restore keeps its start time through %s",
  async (finish) => {
    const { writer, commits } = playback();
    const gate = new VideoProgressGate(writer, 60);
    const player = video();
    gate.handle("loadedmetadata", player);
    player.seeking = true;
    gate.handle("seeking", player);
    spyOn(Date, "now").mockReturnValue(200);
    player.currentTime = 25;
    gate.handle("seeking", player);
    spyOn(Date, "now").mockReturnValue(300);
    if (finish === "seeked") {
      player.seeking = false;
      gate.handle("seeked", player);
    }
    gate.sampleBeforeStop(player);
    writer.dispose();
    await awaitPendingProgressWrites();
    expect(commits).toEqual([{ ...at(25), recordedAt: 200 }]);
  },
);

test.each([
  ["seeked", 0],
  ["stop", 0],
  ["seeked", 60],
  ["stop", 60],
] as const)(
  "a slow seek through %s with resume at %i respects a newer cross-tab deletion",
  async (finish, resumeAt) => {
    const writer = new ProgressWriter(() => anime, source, recordPlaybackProgress);
    const gate = new VideoProgressGate(writer, resumeAt);
    const player = video();
    gate.handle("loadedmetadata", player);
    player.currentTime = 25;
    player.seeking = true;
    gate.handle("seeking", player);
    await awaitPendingProgressWrites();
    expect(await getEpisodeProgress(anime.id, 1)).toBeUndefined();
    spyOn(Date, "now").mockReturnValue(200);
    await recordPlaybackProgress(anime, {
      ...source,
      positionSec: 70,
      durationSec: 100,
      completed: false,
    });
    await removeContinueWatching(anime.id);
    spyOn(Date, "now").mockReturnValue(300);
    if (finish === "seeked") {
      player.seeking = false;
      player.paused = false;
      gate.handle("timeupdate", player);
      gate.handle("seeked", player);
    } else {
      gate.sampleBeforeStop(player);
      writer.dispose();
    }
    await awaitPendingProgressWrites();
    expect((await getEpisodeProgress(anime.id, 1))?.positionSec).toBe(70);
    expect((await getContinueWatchingPage(1, 1)).entries).toEqual([]);
    if (finish === "seeked") {
      player.currentTime = 10;
      gate.handle("seeking", player);
      spyOn(Date, "now").mockReturnValue(400);
      gate.handle("seeked", player);
      await awaitPendingProgressWrites();
      expect(await getEpisodeProgress(anime.id, 1)).toMatchObject({
        positionSec: 10,
        updatedAt: 300,
      });
      expect((await getContinueWatchingPage(1, 1)).entries[0].positionSec).toBe(10);
    }
  },
);

test("teardown saves a pending seek to the same position with its original timestamp", async () => {
  const { writer, commits } = playback();
  const gate = new VideoProgressGate(writer, 0);
  const player = video();
  gate.handle("seeking", player);
  spyOn(Date, "now").mockReturnValue(300);
  gate.sampleBeforeStop(player);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(commits).toEqual([{ ...at(0), recordedAt: 100 }]);
});

test("a no-op restore allows a final sample before teardown", async () => {
  const { writer, commits } = playback();
  const gate = new VideoProgressGate(writer, 25);
  const player = { ...video(), currentTime: 25 };
  gate.handle("loadedmetadata", player);
  gate.handle("pause", player);
  player.currentTime = 25.3;
  gate.sampleBeforeStop(player);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(25.3)]);
});

test("playback recovers without seeked, throttles, and flushes only changed positions", async () => {
  const clock = spyOn(performance, "now").mockReturnValue(0);
  const { writer, commits } = playback();
  const gate = new VideoProgressGate(writer, 25);
  const player = video();
  gate.handle("loadedmetadata", player);
  player.currentTime = 10;
  gate.handle("timeupdate", player);
  player.paused = false;
  player.seeking = true;
  gate.handle("timeupdate", player);
  player.seeking = false;
  player.currentTime = 26;
  gate.handle("timeupdate", player);
  writer.flush();
  player.currentTime = 27;
  gate.handle("timeupdate", player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([]);
  clock.mockReturnValue(10_000);
  player.currentTime = 28;
  gate.handle("timeupdate", player);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(28)]);
  player.currentTime = 29;
  gate.handle("timeupdate", player);
  gate.handle("pause", player);
  gate.handle("pause", player);
  await awaitPendingProgressWrites();
  player.currentTime = 30;
  gate.handle("ended", player);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(28), at(29), { ...at(30), completed: true }]);
});

test.each(["kodik", "tsuki-v1"] as const)(
  "%s restore acknowledgement, pause and disposal stay clean",
  async (bridge) => {
    const { writer, save } = playback();
    const gate = new EmbedProgressGate(writer, 25, bridge);
    const send = mock();
    gate.handle({ type: "time", durationSec: 100 }, send);
    gate.handle({ type: "pause" }, send);
    expect(send).not.toHaveBeenCalled();
    gate.handle({ type: "time", positionSec: 0 }, send);
    if (bridge === "tsuki-v1") {
      expect(send).not.toHaveBeenCalled();
      gate.handle({ type: "ready" }, send);
    }
    gate.handle({ type: "time", positionSec: 1 }, send);
    gate.handle({ type: "pause" }, send);
    gate.handle({ type: "time", positionSec: 23 }, send);
    gate.handle({ type: "time", positionSec: 23.5 }, send);
    gate.handle({ type: "pause" }, send);
    expect(send.mock.calls).toEqual([[{ method: "seek", seconds: 25 }]]);
    writer.dispose();
    await awaitPendingProgressWrites();
    expect(save).not.toHaveBeenCalled();
  },
);

test("Kodik ignores stale positions, recovers from ignored seeks and keeps duration", async () => {
  const clock = spyOn(performance, "now").mockReturnValue(0);
  const { writer, commits } = playback();
  const gate = new EmbedProgressGate(writer, 25, "kodik");
  const send = mock();
  gate.handle({ type: "play" }, send);
  expect(send).toHaveBeenCalledWith({ method: "seek", seconds: 25 });
  gate.handle({ type: "time", durationSec: 100 }, send);
  clock.mockReturnValue(2999);
  gate.handle({ type: "time", positionSec: 1 }, send);
  clock.mockReturnValue(3000);
  gate.handle({ type: "time", positionSec: 3 }, send);
  gate.handle({ type: "pause" }, send);
  gate.handle({ type: "time", positionSec: 4 }, send);
  gate.handle({ type: "pause" }, send);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(4)]);
  gate.handle({ type: "time", positionSec: 4 }, send);
  gate.handle({ type: "pause" }, send);
  gate.handle({ type: "ended" }, send);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(4), { ...at(100), completed: true }]);
});

test.each([
  [0, 2, true],
  [0, 24, false],
  [3, 25, false],
] as const)(
  "after a timeout at %i, distinguish playback from a late restore at %i",
  async (baseline, positionSec, advanced) => {
    const clock = spyOn(performance, "now").mockReturnValue(0);
    const { writer, commits } = playback();
    const gate = new EmbedProgressGate(writer, 25, "kodik");
    const send = mock();
    gate.handle({ type: "play" }, send);
    clock.mockReturnValue(3000);
    gate.handle({ type: "time", positionSec: baseline, durationSec: 100 }, send);
    gate.handle({ type: "time", positionSec }, send);
    gate.handle({ type: "pause" }, send);
    await awaitPendingProgressWrites();
    expect(commits).toEqual(advanced ? [at(positionSec)] : []);
    gate.handle({ type: "time", positionSec: 26 }, send);
    writer.dispose();
    await awaitPendingProgressWrites();
    expect(commits.at(-1)).toEqual(at(26));
  },
);

test("fresh embeds ignore start jitter and track movement in both directions", async () => {
  const { writer, commits } = playback();
  const gate = new EmbedProgressGate(writer, 0, "tsuki-v1");
  const send = mock();
  for (const positionSec of [0, 0.5, 90, 0]) {
    gate.handle({ type: "time", positionSec, durationSec: 100 }, send);
    gate.handle({ type: "pause" }, send);
    await awaitPendingProgressWrites();
  }
  expect(send).not.toHaveBeenCalled();
  expect(commits).toEqual([{ ...at(90), completed: true }, at(0)]);
});

test("switching episodes waits for the outgoing retry and cancelled readers stop waiting", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  const { writer, save, commits } = playback();
  const blocked = Promise.withResolvers<boolean>();
  save.mockReturnValueOnce(blocked.promise);
  writer.record(at(40), true);
  await Promise.resolve();
  expect(save).toHaveBeenCalledTimes(1);
  writer.dispose();
  const reader = new AbortController();
  const cancelled = awaitPendingProgressWrites(reader.signal);
  reader.abort();
  await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  const read = awaitPendingProgressWrites().then(() => [...commits]);
  const next = new ProgressWriter(() => anime, { ...source, episode: 2 }, save);
  next.record(at(10), true);
  blocked.reject(new Error("quota"));
  expect(await read).toEqual([at(40)]);
  await awaitPendingProgressWrites();
  expect(save.mock.calls.map(([, p]) => p.episode)).toEqual([1, 1, 2]);
});

test("an older failed batch never replaces a newer dirty seek", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  const { writer, save, commits } = playback();
  save.mockRejectedValueOnce(new Error("quota"));
  writer.record(at(40), true);
  writer.record(at(60), true);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(60)]);
  expect(save).toHaveBeenCalledTimes(2);
});

test("a failed live write gets one disposal retry before reporting an error", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  const { writer, save, errors } = playback();
  save.mockRejectedValue(new Error("quota"));
  writer.record(at(20), true);
  await awaitPendingProgressWrites();
  expect(errors).toEqual([]);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(save).toHaveBeenCalledTimes(2);
  expect(errors).toEqual([expect.stringContaining("Could not save playback progress")]);
});

test("persistent failure of a final disposal write stops after one retry", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  const { writer, save, commits } = playback();
  save.mockRejectedValue(new Error("quota"));
  writer.record(at(20), false);
  writer.dispose();
  writer.record(at(30), true);
  await awaitPendingProgressWrites();
  writer.dispose();
  writer.flush();
  await awaitPendingProgressWrites();
  expect(save).toHaveBeenCalledTimes(2);
  expect(commits).toEqual([]);
});

test("disposal retries keep the seek time and skip callbacks for stale snapshots", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  const { writer, save, commits } = playback();
  save.mockRejectedValueOnce(new Error("quota")).mockImplementation(recordPlaybackProgress);
  const gate = new VideoProgressGate(writer, 0);
  gate.handle("seeked", { ...video(), currentTime: 25 });
  await awaitPendingProgressWrites();
  await recordPlaybackProgress(
    anime,
    { ...source, positionSec: 70, durationSec: 100, completed: false },
    200,
  );
  spyOn(Date, "now").mockReturnValue(300);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(save.mock.calls.map(([, , time]) => time)).toEqual([100, 100]);
  expect(commits).toEqual([]);
  expect((await getEpisodeProgress(anime.id, 1))?.positionSec).toBe(70);
  expect((await getContinueWatchingPage(1, 1)).entries[0].positionSec).toBe(70);
  spyOn(Date, "now").mockReturnValue(400);
  const fresh = new ProgressWriter(
    () => anime,
    source,
    save,
    (p) => commits.push(p),
  );
  new VideoProgressGate(fresh, 70).handle("seeked", { ...video(), currentTime: 25 });
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(25)]);
  expect((await getEpisodeProgress(anime.id, 1))?.positionSec).toBe(25);
  expect((await getContinueWatchingPage(1, 1)).entries[0].positionSec).toBe(25);
});

test.each([true, false])("Kodik completion with duration first = %p", async (first) => {
  const { writer, commits } = playback();
  const gate = new EmbedProgressGate(writer, 0, "kodik");
  const send = mock();
  const duration = { type: "time", durationSec: 100 } as const;
  if (first) gate.handle(duration, send);
  gate.handle({ type: "time", positionSec: 95 }, send);
  if (!first) gate.handle(duration, send);
  gate.handle({ type: "pause" }, send);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([{ ...at(95), completed: true }]);
});

test("Kodik clamps resume and duration alone stays clean until movement", async () => {
  const { writer, save, commits } = playback();
  const gate = new EmbedProgressGate(writer, 150, "kodik");
  const send = mock();
  const duration = { type: "time", durationSec: 100 } as const;
  gate.handle(duration, send);
  gate.handle({ type: "play" }, send);
  expect(send).toHaveBeenCalledWith({ method: "seek", seconds: 100 });
  gate.handle(duration, send);
  gate.handle({ type: "time", positionSec: 100 }, send);
  gate.handle(duration, send);
  gate.handle({ type: "pause" }, send);
  await awaitPendingProgressWrites();
  expect(save).not.toHaveBeenCalled();
  gate.handle({ type: "time", positionSec: 80 }, send);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(80)]);
});

test("late Kodik duration cannot overwrite a newer seek from another tab", async () => {
  const writer = new ProgressWriter(() => anime, source, recordPlaybackProgress);
  const gate = new EmbedProgressGate(writer, 0, "kodik");
  const send = mock();
  gate.handle({ type: "time", positionSec: 95 }, send);
  gate.handle({ type: "pause" }, send);
  await awaitPendingProgressWrites();
  await recordPlaybackProgress(
    anime,
    { ...source, positionSec: 40, durationSec: 100, completed: false },
    200,
  );
  spyOn(Date, "now").mockReturnValue(300);
  gate.handle({ type: "time", durationSec: 100 }, send);
  writer.dispose();
  await awaitPendingProgressWrites();
  expect(await getEpisodeProgress(anime.id, 1)).toMatchObject({ positionSec: 40, updatedAt: 200 });
});

test.each(["pause", "ended"] as const)(
  "duration after %s immediately updates completion at the original action time",
  async (type) => {
    const { writer, commits } = playback();
    const gate = new EmbedProgressGate(writer, 0, "kodik");
    const send = mock();
    const positionSec = type === "ended" ? 40 : 95;
    gate.handle({ type: "time", positionSec }, send);
    gate.handle({ type }, send);
    await awaitPendingProgressWrites();
    const end = { ...at(positionSec), completed: true };
    expect(commits).toEqual([{ ...end, durationSec: null, completed: type === "ended" }]);
    spyOn(Date, "now").mockReturnValue(300);
    gate.handle({ type: "time", durationSec: 100 }, send);
    await awaitPendingProgressWrites();
    expect(commits.at(-1)).toEqual(end);
  },
);

test("tsuki-v1 updates completion once when duration arrives at the same position", async () => {
  const { writer, commits } = playback();
  const gate = new EmbedProgressGate(writer, 0, "tsuki-v1");
  const send = mock();
  gate.handle({ type: "time", positionSec: 95 }, send);
  const completed = { ...at(95), completed: true };
  spyOn(Date, "now").mockReturnValue(300);
  for (let i = 0; i < 2; i++) {
    gate.handle({ type: "time", positionSec: 95, durationSec: 100 }, send);
    gate.handle({ type: "pause" }, send);
    await awaitPendingProgressWrites();
  }
  expect(commits).toEqual([completed]);
});

test("Kodik clamps a pending seek when duration follows play", async () => {
  const { writer, commits } = playback();
  const gate = new EmbedProgressGate(writer, 150, "kodik");
  const send = mock();
  gate.handle({ type: "play" }, send);
  expect(send).toHaveBeenCalledWith({ method: "seek", seconds: 150 });
  gate.handle({ type: "time", durationSec: 100 }, send);
  gate.handle({ type: "time", positionSec: 100 }, send);
  gate.handle({ type: "time", positionSec: 40 }, send);
  gate.handle({ type: "pause" }, send);
  await awaitPendingProgressWrites();
  expect(commits).toEqual([at(40)]);
});
